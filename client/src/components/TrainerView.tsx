import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Eye,
  FlipVertical2,
  Lightbulb,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react';
import { ChessBoard, type BoardArrow, type SquareHighlight } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { SparringPane, type SparringConfig } from './SparringPane';
import { api } from '../lib/api';
import { boardAudio } from '../lib/sound';
import {
  formatEvalLabel,
  stockfish,
  type EngineAnalysis,
  type MoveEvaluation,
} from '../lib/stockfish';
import type {
  MoveNode,
  OpeningSummary,
  ReviewResult,
  SrsRating,
  TrainingCardItem,
} from '../../../shared/src/types.js';

export type TrainMode = 'review' | 'learn' | 'weak' | 'blitz';

interface TrainerViewProps {
  openings: OpeningSummary[];
  initialOpeningId?: string;
  initialMode?: TrainMode;
  initialNodeId?: string;
  embedded?: boolean;
  onSyncChange: (openingId: string, mode: TrainMode) => void;
  onDataUpdated: () => void;
  onOpenLearn: (openingId?: string) => void;
}

interface FeedbackState {
  tone: 'neutral' | 'correct' | 'warning' | 'error';
  headline: string;
  detail: string;
  rationale?: string;
  reviewResult?: ReviewResult;
  engineEval?: MoveEvaluation;
}

interface SurpriseInjection {
  active: boolean;
  fen: string;
  opponentSan: string;
  opponentUci: string;
  leadInSans: string[];
  answered: boolean;
  evaluation: MoveEvaluation | null;
}

const START_FEN = new Chess().fen();

export const TrainerView: React.FC<TrainerViewProps> = ({
  openings,
  initialOpeningId = '',
  initialMode = 'review',
  initialNodeId,
  embedded = false,
  onSyncChange,
  onDataUpdated,
  onOpenLearn,
}) => {
  const [selectedOpeningId, setSelectedOpeningId] = useState<string>(initialOpeningId);
  const [mode, setMode] = useState<TrainMode>(initialMode);
  const [focusedNodeId, setFocusedNodeId] = useState<string | undefined>(initialNodeId);
  const [startStyle, setStartStyle] = useState<'smart-jump' | 'full-line'>('smart-jump');
  const [mixDeviations, setMixDeviations] = useState<boolean>(false);
  const [blitzEnabled, setBlitzEnabled] = useState<boolean>(initialMode === 'blitz');
  const [optionsOpen, setOptionsOpen] = useState<boolean>(false);
  const optionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!optionsOpen) return;
    const onDown = (e: PointerEvent) => {
      if (optionsRef.current && !optionsRef.current.contains(e.target as Node)) {
        setOptionsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOptionsOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [optionsOpen]);

  const [queue, setQueue] = useState<TrainingCardItem[]>([]);
  const [cardIndex, setCardIndex] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<boolean>(false);

  // Current interactive board cursor within `currentCard.pathFromRoot`
  // stepIndex = how many plies of pathFromRoot are already played on the board
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  const [learnPhase, setLearnPhase] = useState<'guided' | 'recall'>('recall');
  const [flipped, setFlipped] = useState<boolean>(false);

  // Per-card attempt tracking
  const [mistakes, setMistakes] = useState<number>(0);
  const [usedHint, setUsedHint] = useState<boolean>(false);
  const [playedAlternative, setPlayedAlternative] = useState<boolean>(false);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0); // 1=origin square, 2=full arrow
  const [cardCompleted, setCardCompleted] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [flashWrongSq, setFlashWrongSq] = useState<string | null>(null);
  const [sessionReviewed, setSessionReviewed] = useState<number>(0);
  const [sessionClean, setSessionClean] = useState<number>(0);
  const [checkingMove, setCheckingMove] = useState<boolean>(false);

  // Optional surprise off-book injection
  const [surprise, setSurprise] = useState<SurpriseInjection | null>(null);

  // Post-move engine inspection (always hidden before answer)
  const [inspectEngine, setInspectEngine] = useState<boolean>(false);
  const [engineAnalysis, setEngineAnalysis] = useState<EngineAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(false);

  // Blitz 5s Instinct Drill state
  const BLITZ_LIMIT_MS = 5000;
  const [blitzMsLeft, setBlitzMsLeft] = useState<number>(BLITZ_LIMIT_MS);
  const [blitzStreak, setBlitzStreak] = useState<number>(0);
  const [blitzBest, setBlitzBest] = useState<number>(0);
  const [blitzTotalMs, setBlitzTotalMs] = useState<number>(0);
  const [blitzSolved, setBlitzSolved] = useState<number>(0);
  const [sparring, setSparring] = useState<SparringConfig | null>(null);

  const cardStartTimeRef = useRef<number>(Date.now());
  const autoPlayTimerRef = useRef<number | null>(null);

  // Sync external navigation props (e.g., coming from Ledger "Drill Weak Spots")
  useEffect(() => {
    setSelectedOpeningId(initialOpeningId);
    setMode(initialMode);
    setFocusedNodeId(initialNodeId);
  }, [initialOpeningId, initialMode, initialNodeId]);

  const currentCard: TrainingCardItem | null = queue[cardIndex] ?? null;

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setSurprise(null);
    try {
      const apiMode = focusedNodeId ? 'weak' : mode === 'blitz' ? 'review' : mode;
      const res = await api.getTrainingQueue({
        mode: apiMode,
        openingId: selectedOpeningId || undefined,
        nodeId: focusedNodeId,
        limit: 24,
      });
      setQueue(res.items);
      setFallbackNotice(res.fallbackToNew);
      setCardIndex(0);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load training queue');
    } finally {
      setLoading(false);
    }
  }, [mode, selectedOpeningId, focusedNodeId]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  // Initialize each new card cleanly
  const setupCard = useCallback(
    (card: TrainingCardItem | null, forceRecall = false) => {
      if (autoPlayTimerRef.current) {
        window.clearTimeout(autoPlayTimerRef.current);
        autoPlayTimerRef.current = null;
      }
      setMistakes(0);
      setUsedHint(false);
      setPlayedAlternative(false);
      setHintLevel(0);
      setCardCompleted(false);
      setFeedback(null);
      setFlashWrongSq(null);
      setFlipped(false);
      setInspectEngine(false);
      setEngineAnalysis(null);
      setSurprise(null);
      setViewIndex(null);
      setBlitzMsLeft(BLITZ_LIMIT_MS);

      if (!card) return;

      const isNewCard = !card.progress || (card.progress.correctCount === 0 && card.progress.wrongCount === 0);
      const shouldGuide = mode === 'learn' && isNewCard && !forceRecall;
      setLearnPhase(shouldGuide ? 'guided' : 'recall');

      const targetIdx = Math.max(0, card.pathFromRoot.length - 1);

      if (startStyle === 'smart-jump' || shouldGuide) {
        // Auto-step briefly from previous move so the opponent's last move feels alive
        const preIdx = Math.max(0, targetIdx - 1);
        setStepIndex(preIdx);
        if (preIdx < targetIdx) {
          autoPlayTimerRef.current = window.setTimeout(() => {
            setStepIndex(targetIdx);
            boardAudio.playMove(false);
            cardStartTimeRef.current = Date.now();
          }, 260);
        } else {
          cardStartTimeRef.current = Date.now();
        }
      } else {
        // Full-line mode: start at move 1 (if Black, auto-play White's 1st move)
        if (card.openingSide === 'black' && card.pathFromRoot.length > 1) {
          setStepIndex(0);
          autoPlayTimerRef.current = window.setTimeout(() => {
            setStepIndex(1);
            boardAudio.playMove(false);
            cardStartTimeRef.current = Date.now();
          }, 280);
        } else {
          setStepIndex(0);
          cardStartTimeRef.current = Date.now();
        }
      }
    },
    [mode, startStyle]
  );

  useEffect(() => {
    setupCard(currentCard);
    return () => {
      if (autoPlayTimerRef.current) window.clearTimeout(autoPlayTimerRef.current);
    };
  }, [currentCard, setupCard]);

  // Compute displayed FEN, lastMove, orientation
  const orientation = useMemo<'white' | 'black'>(() => {
    const base = currentCard?.openingSide ?? 'white';
    return flipped ? (base === 'white' ? 'black' : 'white') : base;
  }, [currentCard?.openingSide, flipped]);

  // Safe lookback cursor: lets you step back/forward with arrows or move pills without losing your turn
  const maxViewableIndex = useMemo(() => {
    if (!currentCard || surprise?.active) return 0;
    return cardCompleted ? currentCard.pathFromRoot.length : stepIndex;
  }, [currentCard, surprise?.active, cardCompleted, stepIndex]);

  const displayedIndex = surprise?.active
    ? stepIndex
    : viewIndex !== null
      ? Math.min(viewIndex, maxViewableIndex)
      : stepIndex;

  const isLookingBack = Boolean(
    !surprise?.active && !cardCompleted && viewIndex !== null && viewIndex < stepIndex
  );

  const goBackMove = useCallback(() => {
    if (!currentCard || surprise?.active) return;
    const cur = viewIndex !== null ? Math.min(viewIndex, maxViewableIndex) : stepIndex;
    if (cur > 0) setViewIndex(cur - 1);
  }, [currentCard, surprise?.active, viewIndex, maxViewableIndex, stepIndex]);

  const goForwardMove = useCallback(() => {
    if (!currentCard || surprise?.active) return;
    const cur = viewIndex !== null ? Math.min(viewIndex, maxViewableIndex) : stepIndex;
    if (cur < maxViewableIndex) {
      const next = cur + 1;
      setViewIndex(next === stepIndex && !cardCompleted ? null : next);
    }
  }, [currentCard, surprise?.active, viewIndex, maxViewableIndex, stepIndex, cardCompleted]);

  const jumpToMoveIndex = useCallback(
    (targetIdx: number) => {
      if (!currentCard || surprise?.active) return;
      const clamped = Math.max(0, Math.min(maxViewableIndex, targetIdx));
      setViewIndex(clamped === stepIndex && !cardCompleted ? null : clamped);
    },
    [currentCard, surprise?.active, maxViewableIndex, stepIndex, cardCompleted]
  );

  const activeFen = useMemo(() => {
    if (surprise?.active) return surprise.fen;
    if (!currentCard) return START_FEN;
    if (displayedIndex <= 0) return START_FEN;
    const node = currentCard.pathFromRoot[Math.min(displayedIndex - 1, currentCard.pathFromRoot.length - 1)];
    return node?.fenAfter ?? START_FEN;
  }, [currentCard, displayedIndex, surprise]);

  const lastMoveUci = useMemo(() => {
    if (surprise?.active) return surprise.opponentUci;
    if (!currentCard || displayedIndex <= 0) return null;
    const node = currentCard.pathFromRoot[Math.min(displayedIndex - 1, currentCard.pathFromRoot.length - 1)];
    return node?.uci ?? null;
  }, [currentCard, displayedIndex, surprise]);

  // Expected next move node at the current live stepIndex
  const expectedNode: MoveNode | null = useMemo(() => {
    if (!currentCard || surprise?.active || isLookingBack) return null;
    return currentCard.pathFromRoot[stepIndex] ?? null;
  }, [currentCard, stepIndex, surprise, isLookingBack]);

  const isAtTargetPosition = Boolean(
    currentCard && !surprise?.active && stepIndex === currentCard.pathFromRoot.length - 1
  );

  // 5-second Blitz Instinct countdown timer
  const isBlitzActive = blitzEnabled || mode === 'blitz';
  useEffect(() => {
    if (
      !isBlitzActive ||
      !currentCard ||
      cardCompleted ||
      !isAtTargetPosition ||
      isLookingBack ||
      surprise?.active ||
      sparring
    ) {
      return;
    }

    const startTs = Date.now();
    setBlitzMsLeft(BLITZ_LIMIT_MS);
    const interval = window.setInterval(() => {
      const left = Math.max(0, BLITZ_LIMIT_MS - (Date.now() - startTs));
      setBlitzMsLeft(left);
      if (left <= 0) {
        window.clearInterval(interval);
        boardAudio.playMistake();
        setBlitzStreak(0);
        setMistakes((m) => Math.max(1, m + 1));
        setHintLevel(2);
        setFeedback({
          tone: 'error',
          headline: `Time up: play ${currentCard.node.san}`,
          detail: 'Play the highlighted move to continue your blitz streak.',
          rationale: currentCard.node.comment || undefined,
        });
      }
    }, 60);

    return () => window.clearInterval(interval);
  }, [isBlitzActive, currentCard, cardCompleted, isAtTargetPosition, isLookingBack, surprise?.active, sparring]);

  // Optional engine inspection after a card is completed
  useEffect(() => {
    if (!inspectEngine || (!cardCompleted && !surprise?.answered)) return;
    let cancelled = false;
    setAnalyzing(true);
    void stockfish.analyzePosition(activeFen, { multiPv: 3 }).then((res) => {
      if (!cancelled) {
        setEngineAnalysis(res);
        setAnalyzing(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [inspectEngine, cardCompleted, surprise?.answered, activeFen]);

  // Keyboard shortcuts: H = Hint, Enter = Next when completed, ArrowLeft/Right = step review
  const handleNextCard = useCallback(async () => {
    if (!currentCard) return;

    // Optional Surprise Deviation Injection (~30% chance in review mode when toggle is on)
    if (
      mixDeviations &&
      !surprise?.active &&
      mode === 'review' &&
      currentCard.pathFromRoot.length >= 4 &&
      Math.random() < 0.35
    ) {
      // Pick the parent opponent move position and ask Stockfish for an off-book reply
      const parentIdx = currentCard.pathFromRoot.length - 2;
      const opponentNode = currentCard.pathFromRoot[parentIdx];
      if (opponentNode) {
        setCheckingMove(true);
        const surpriseReply = await stockfish.pickSurpriseOpponentMove(opponentNode.fenBefore, [
          opponentNode.uci,
        ]);
        setCheckingMove(false);
        if (surpriseReply) {
          const ch = new Chess(opponentNode.fenBefore);
          ch.move({
            from: surpriseReply.uci.slice(0, 2),
            to: surpriseReply.uci.slice(2, 4),
            promotion: surpriseReply.uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
          });
          boardAudio.playMove(false);
          setSurprise({
            active: true,
            fen: ch.fen(),
            opponentSan: surpriseReply.san,
            opponentUci: surpriseReply.uci,
            leadInSans: [
              ...currentCard.pathFromRoot.slice(0, parentIdx).map((n) => n.san),
              surpriseReply.san,
            ],
            answered: false,
            evaluation: null,
          });
          setFeedback({
            tone: 'warning',
            headline: `Surprise off-book move: ${surpriseReply.san}`,
            detail:
              'Your opponent deviated from theory. Play the strongest practical response — Stockfish will grade your move.',
          });
          return;
        }
      }
    }

    setSurprise(null);
    if (cardIndex + 1 < queue.length) {
      setCardIndex((prev) => prev + 1);
    } else {
      // Refresh queue from server
      setFocusedNodeId(undefined);
      void loadQueue();
    }
  }, [currentCard, mixDeviations, surprise?.active, mode, cardIndex, queue.length, loadQueue]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goBackMove();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goForwardMove();
      } else if (e.key === 'Home') {
        e.preventDefault();
        jumpToMoveIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        jumpToMoveIndex(maxViewableIndex);
      } else if (e.key === 'h' || e.key === 'H') {
        if (!cardCompleted && expectedNode && !surprise?.active && !isLookingBack) {
          setUsedHint(true);
          setHintLevel((prev) => (prev === 0 ? 1 : 2));
        }
      } else if (e.key === 'Enter' && (cardCompleted || surprise?.answered)) {
        void handleNextCard();
      } else if (e.key === 'f' || e.key === 'F') {
        setFlipped((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cardCompleted,
    expectedNode,
    surprise?.active,
    surprise?.answered,
    handleNextCard,
    goBackMove,
    goForwardMove,
    jumpToMoveIndex,
    maxViewableIndex,
    isLookingBack,
  ]);

  const handleSurpriseMove = async (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    if (!surprise || surprise.answered || checkingMove) return;
    const uci = `${from}${to}${promotion ?? ''}`;
    const chess = new Chess(surprise.fen);
    const move = chess.move({ from, to, promotion });
    if (!move) return;

    boardAudio.playMove(Boolean(move.captured));
    setCheckingMove(true);
    try {
      const evaluation = await stockfish.evaluateUserMove(surprise.fen, uci, { depth: 12, movetimeMs: 850 });
      const good = ['best', 'great', 'playable'].includes(evaluation.classification);
      if (good) boardAudio.playCorrect();
      else boardAudio.playMistake();

      setSurprise((prev) =>
        prev
          ? {
              ...prev,
              fen: chess.fen(),
              answered: true,
              evaluation,
            }
          : null
      );

      setFeedback({
        tone: good ? 'correct' : evaluation.classification === 'inaccuracy' ? 'warning' : 'error',
        headline: good
          ? `${evaluation.playedSan} — ${evaluation.classification === 'best' ? 'Best engine response' : 'Strong response'}`
          : `${evaluation.playedSan} — ${evaluation.classification} (${evaluation.cpLoss} cp loss)`,
        detail: good
          ? `Evaluation ${formatEvalLabel(evaluation.evalAfterWhiteCp, evaluation.mateAfterWhite)}. Top continuation: ${evaluation.bestLineSan.join(' ')}`
          : `Best was ${evaluation.bestMoveSan} (${evaluation.bestLineSan.join(' ')}).${
              evaluation.refutationLineSan.length > 0
                ? ` Opponent punishes with ${evaluation.refutationLineSan.slice(0, 3).join(' ')}.`
                : ''
            }`,
        engineEval: evaluation,
      });
    } finally {
      setCheckingMove(false);
    }
  };

  const handleBoardMove = async (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    if (surprise?.active) {
      void handleSurpriseMove(from, to, promotion);
      return;
    }

    if (!currentCard || !expectedNode || cardCompleted || checkingMove) return;

    const uci = `${from}${to}${promotion ?? ''}`;
    const chess = new Chess(activeFen);
    const played = chess.move({ from, to, promotion });
    if (!played) return;

    // 1. Exact expected repertoire move!
    if (uci === expectedNode.uci) {
      boardAudio.playMove(Boolean(played.captured));

      // Learn Mode Phase 1 (Guided walkthrough) -> immediately reset for active recall!
      if (learnPhase === 'guided' && isAtTargetPosition) {
        setStepIndex(stepIndex + 1);
        setFeedback({
          tone: 'neutral',
          headline: `Guided move played: ${expectedNode.san}`,
          detail: 'Now play it from memory without the guide arrow.',
          rationale: expectedNode.comment || undefined,
        });
        autoPlayTimerRef.current = window.setTimeout(() => {
          setupCard(currentCard, true);
        }, 1250);
        return;
      }

      // If in Full-Line mode and NOT yet at the final target ply, advance and auto-play opponent reply
      if (!isAtTargetPosition) {
        const nextIdx = stepIndex + 1;
        setStepIndex(nextIdx);
        setFeedback({
          tone: 'correct',
          headline: `Correct lead-in: ${expectedNode.san}`,
          detail: 'Continuing down the variation...',
        });
        if (nextIdx < currentCard.pathFromRoot.length - 1) {
          autoPlayTimerRef.current = window.setTimeout(() => {
            setStepIndex(nextIdx + 1);
            boardAudio.playMove(false);
            cardStartTimeRef.current = Date.now();
          }, 340);
        }
        return;
      }

      // Target position completed! Record SRS review on backend
      setStepIndex(stepIndex + 1);
      setCardCompleted(true);
      boardAudio.playCorrect();
      const responseMs = Math.max(400, Date.now() - cardStartTimeRef.current);

      try {
        const result = await api.submitReview({
          nodeId: currentCard.node.id,
          openingId: currentCard.openingId,
          mistakes,
          usedHint,
          playedAlternative,
          responseMs,
          mode: startStyle === 'full-line' ? 'full-line' : mode === 'blitz' ? 'review' : mode,
        });

        setSessionReviewed((n) => n + 1);
        if (mistakes === 0 && !usedHint) setSessionClean((n) => n + 1);

        if (isBlitzActive) {
          if (mistakes === 0 && !usedHint) {
            setBlitzSolved((s) => s + 1);
            setBlitzTotalMs((t) => t + responseMs);
            setBlitzStreak((st) => {
              const nextSt = st + 1;
              setBlitzBest((b) => Math.max(b, nextSt));
              return nextSt;
            });
          } else {
            setBlitzStreak(0);
          }
        }

        // If a mistake happened, re-queue this card 3 spots ahead so you drill it again this session!
        if (mistakes > 0) {
          setQueue((prev) => {
            const insertAt = Math.min(prev.length, cardIndex + 3);
            const copy = [...prev];
            copy.splice(insertAt, 0, {
              ...currentCard,
              progress: result.progress,
              masteryScore: result.masteryScore,
              priorityReason: 'relearning',
            });
            return copy;
          });
        }

        const ratingName = ['', 'Again', 'Hard', 'Good', 'Easy'][result.ratingUsed];
        setFeedback({
          tone: mistakes > 0 ? 'warning' : 'correct',
          headline:
            mistakes === 0
              ? `Correct: ${expectedNode.san}${expectedNode.nag ?? ''}`
              : `Locked in: ${expectedNode.san}${expectedNode.nag ?? ''} (re-queued for this session)`,
          detail: `Scheduled as ${ratingName} — next review in ${result.nextDueLabel}. Position mastery ${result.previousMasteryScore}% to ${result.masteryScore}%.`,
          rationale: expectedNode.comment || undefined,
          reviewResult: result,
        });
        onDataUpdated();
      } catch (err) {
        setFeedback({
          tone: 'error',
          headline: `Correct move (${expectedNode.san}), but failed to save progress`,
          detail: err instanceof Error ? err.message : 'Network error',
        });
      }
      return;
    }

    // 2. Check if move is a sibling repertoire variation at the exact same parent!
    const siblingMatch = isAtTargetPosition
      ? currentCard.siblingsAtParent.find((s) => s.uci === uci)
      : undefined;

    if (siblingMatch) {
      boardAudio.playMove(false);
      setPlayedAlternative(true);
      setFeedback({
        tone: 'warning',
        headline: `Playable repertoire alternative: ${played.san}`,
        detail: `${played.san}${siblingMatch.variationName ? ` (${siblingMatch.variationName})` : ''} is also in your repertoire, but this drill tests ${
          currentCard.node.variationName || 'a different branch'
        }. Try the target move!`,
      });
      return;
    }

    // 3. Quick engine check to distinguish strong playable alternative vs genuine mistake!
    setCheckingMove(true);
    let engineAlt = false;
    let engineNote = '';
    try {
      const ev = await stockfish.evaluateUserMove(activeFen, uci, { depth: 10, movetimeMs: 500 });
      if (ev.cpLoss <= 45 && !ev.isTopMove) {
        engineAlt = true;
        engineNote = `Stockfish rates ${played.san} playable (${ev.cpLoss} cp difference), though your repertoire chooses a different move.`;
      } else if (ev.isTopMove) {
        engineAlt = true;
        engineNote = `Stockfish likes ${played.san}, though your trained repertoire branch plays another line here.`;
      } else if (ev.refutationLineSan.length > 0) {
        engineNote = `After ${played.san}, opponent has ${ev.refutationLineSan.slice(0, 2).join(' ')} (${ev.cpLoss} cp loss).`;
      }
    } catch {
      // Ignore engine timeout, fall through to repertoire check
    } finally {
      setCheckingMove(false);
    }

    if (engineAlt) {
      boardAudio.playMove(false);
      setPlayedAlternative(true);
      setFeedback({
        tone: 'warning',
        headline: `Playable alternative: ${played.san}`,
        detail: `${engineNote} Try finding your repertoire move instead (press H for a hint).`,
      });
      return;
    }

    // 4. Genuine mistake
    boardAudio.playMistake();
    const nextMistakes = mistakes + 1;
    setMistakes(nextMistakes);
    setFlashWrongSq(to);
    window.setTimeout(() => setFlashWrongSq(null), 650);

    if (nextMistakes >= 2) {
      setHintLevel(2);
      setFeedback({
        tone: 'error',
        headline: `Not quite: ${played.san} misses the repertoire move`,
        detail: `${engineNote ? `${engineNote} ` : ''}Play ${expectedNode.san} (shown by the green arrow) to reinforce this position.`,
        rationale: expectedNode.comment || undefined,
      });
    } else {
      setHintLevel(1);
      setFeedback({
        tone: 'error',
        headline: `Incorrect: ${played.san}`,
        detail: `${engineNote ? `${engineNote} ` : ''}Try again — the piece to move is highlighted, or click "Show best move".`,
      });
    }
  };

  const handleManualOverride = async (rating: SrsRating) => {
    const logId = feedback?.reviewResult?.reviewLogId;
    if (!logId) return;
    try {
      const updated = await api.overrideReviewRating(logId, rating);
      const ratingName = ['', 'Again', 'Hard', 'Good', 'Easy'][updated.ratingUsed];
      setFeedback((prev) =>
        prev
          ? {
              ...prev,
              detail: `Schedule overridden to ${ratingName} — next review in ${updated.nextDueLabel}. Position mastery ${updated.masteryScore}%.`,
              reviewResult: updated,
            }
          : prev
      );
      onDataUpdated();
    } catch {
      // keep existing UI intact
    }
  };

  // Board arrows & highlights
  const arrows = useMemo<BoardArrow[]>(() => {
    const list: BoardArrow[] = [];
    if (surprise?.active && surprise.answered && surprise.evaluation) {
      const best = surprise.evaluation.bestMoveUci;
      if (best && best.length >= 4) {
        list.push({ from: best.slice(0, 2), to: best.slice(2, 4), kind: 'best' });
      }
      return list;
    }
    if (!expectedNode || cardCompleted) {
      if (inspectEngine && engineAnalysis?.bestMoveUci) {
        const b = engineAnalysis.bestMoveUci;
        list.push({ from: b.slice(0, 2), to: b.slice(2, 4), kind: 'best' });
      }
      return list;
    }
    if (learnPhase === 'guided' || hintLevel === 2) {
      list.push({
        from: expectedNode.uci.slice(0, 2),
        to: expectedNode.uci.slice(2, 4),
        kind: learnPhase === 'guided' ? 'hint' : 'best',
      });
    }
    return list;
  }, [surprise, expectedNode, cardCompleted, inspectEngine, engineAnalysis, learnPhase, hintLevel]);

  const highlights = useMemo<SquareHighlight[]>(() => {
    const list: SquareHighlight[] = [];
    if (flashWrongSq) {
      list.push({ square: flashWrongSq, kind: 'wrong' });
    }
    if (!cardCompleted && expectedNode && hintLevel === 1 && learnPhase === 'recall' && !surprise?.active) {
      list.push({ square: expectedNode.uci.slice(0, 2), kind: 'hint' });
    }
    if (cardCompleted && currentCard) {
      list.push({ square: currentCard.node.uci.slice(2, 4), kind: 'correct' });
    }
    return list;
  }, [flashWrongSq, cardCompleted, expectedNode, hintLevel, learnPhase, surprise?.active, currentCard]);

  // Nearest variation title along path
  const activeVariationLabel = useMemo(() => {
    if (!currentCard) return '';
    for (let i = currentCard.pathFromRoot.length - 1; i >= 0; i--) {
      if (currentCard.pathFromRoot[i].variationName) {
        return currentCard.pathFromRoot[i].variationName!;
      }
    }
    return currentCard.openingName;
  }, [currentCard]);

  const evalVisible = Boolean(
    (surprise?.active && surprise.answered) || (cardCompleted && inspectEngine && engineAnalysis)
  );
  const evalWhiteCp = surprise?.evaluation?.evalAfterWhiteCp ?? engineAnalysis?.evalWhiteCp ?? 0;
  const evalMateWhite = surprise?.evaluation?.mateAfterWhite ?? engineAnalysis?.mateWhite ?? null;

  if (sparring) {
    return <SparringPane config={sparring} onExit={() => setSparring(null)} />;
  }

  const activeOptionsCount =
    (startStyle === 'full-line' ? 1 : 0) + (isBlitzActive ? 1 : 0) + (mixDeviations ? 1 : 0);

  return (
    <div className={embedded ? '' : 'container'}>
      <div className="toolbar-row" style={{ marginBottom: 16, justifyContent: 'space-between' }}>
        <div className="toolbar-row">
          <label className="sr-only" htmlFor="trainer-opening-select">
            Filter opening
          </label>
          <select
            id="trainer-opening-select"
            className="select"
            style={{ width: 'auto', minWidth: 210 }}
            value={selectedOpeningId}
            onChange={(e) => {
              const next = e.target.value;
              setSelectedOpeningId(next);
              setFocusedNodeId(undefined);
              onSyncChange(next, mode);
            }}
          >
            <option value="">All openings</option>
            {openings.map((op) => (
              <option key={op.id} value={op.id}>
                {op.name} ({op.side === 'white' ? 'White' : 'Black'})
              </option>
            ))}
          </select>

          {!embedded && (
            <div className="segmented" role="tablist" aria-label="Review mode">
              {(
                [
                  ['review', 'Review due'],
                  ['weak', 'Weak spots'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  className={`segmented__btn ${mode === m ? 'segmented__btn--active' : ''}`}
                  onClick={() => {
                    setMode(m);
                    setFocusedNodeId(undefined);
                    onSyncChange(selectedOpeningId, m);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="settings-anchor" ref={optionsRef}>
          <button
            type="button"
            className={`btn btn--sm ${optionsOpen || activeOptionsCount > 0 ? 'icon-btn--active' : ''}`}
            onClick={() => setOptionsOpen((o) => !o)}
            aria-expanded={optionsOpen}
            aria-haspopup="dialog"
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Drill options{activeOptionsCount > 0 ? ` (${activeOptionsCount})` : ''}</span>
          </button>

          {optionsOpen && (
            <div className="settings-popover" role="dialog" aria-label="Drill options">
              <div className="settings-popover__head">
                <h2 style={{ fontSize: 'var(--text-md)' }}>Drill options</h2>
              </div>
              <div className="settings-popover__body">
                <div className="settings-group">
                  <span className="field__label">Starting point</span>
                  <div className="segmented" role="group" aria-label="Line starting point">
                    <button
                      type="button"
                      className={`segmented__btn ${startStyle === 'smart-jump' ? 'segmented__btn--active' : ''}`}
                      onClick={() => setStartStyle('smart-jump')}
                    >
                      Smart jump
                    </button>
                    <button
                      type="button"
                      className={`segmented__btn ${startStyle === 'full-line' ? 'segmented__btn--active' : ''}`}
                      onClick={() => setStartStyle('full-line')}
                    >
                      Full line
                    </button>
                  </div>
                </div>

                <label className="switch-row">
                  <span>Blitz 5-second timer</span>
                  <input
                    type="checkbox"
                    className="toggle-checkbox"
                    checked={isBlitzActive}
                    onChange={(e) => {
                      setBlitzEnabled(e.target.checked);
                      if (!e.target.checked && mode === 'blitz') setMode('review');
                    }}
                  />
                </label>

                <label className="switch-row">
                  <span>Mix Stockfish surprise deviations</span>
                  <input
                    type="checkbox"
                    className="toggle-checkbox"
                    checked={mixDeviations}
                    onChange={(e) => setMixDeviations(e.target.checked)}
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="workbench">
          <div className="skeleton" style={{ aspectRatio: '1 / 1', maxWidth: 560 }} />
          <div className="study-panel">
            <div className="study-section">
              <div className="skeleton" style={{ width: '55%', height: 26 }} />
              <div className="skeleton" style={{ width: '85%', height: 18 }} />
              <div className="skeleton" style={{ width: '100%', height: 90 }} />
            </div>
          </div>
        </div>
      ) : loadError ? (
        <div className="empty-state" role="alert">
          <h3>Could not load training queue</h3>
          <p>{loadError}</p>
          <button type="button" className="btn btn--primary" onClick={() => void loadQueue()}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : !currentCard ? (
        <div className="empty-state">
          <CheckCircle2 size={32} aria-hidden="true" />
          <h3>
            {mode === 'weak'
              ? 'No weak spots flagged right now'
              : mode === 'learn'
                ? 'Every position in this scope has been introduced'
                : 'All due reviews caught up'}
          </h3>
          <p>
            {mode === 'weak'
              ? 'Your studied lines currently hold solid accuracy with zero flagged trouble spots. Switch to Review due or Learn new lines.'
              : 'Switch to Learn new to unlock deeper branches, or open Scenarios to test off-book traps.'}
          </p>
          <div className="toolbar-row">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => onOpenLearn(selectedOpeningId || undefined)}
            >
              Learn a new opening course
            </button>
            {selectedOpeningId && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSelectedOpeningId('');
                  setFocusedNodeId(undefined);
                }}
              >
                Show all openings
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="workbench">
          <div className="board-column">
            {isBlitzActive && (
              <div className="blitz-bar" aria-label="Blitz recall timer">
                <div className="blitz-bar__meta tabular">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <Zap size={14} aria-hidden="true" />
                    {(blitzMsLeft / 1000).toFixed(1)}s
                  </span>
                  <span>
                    Streak {blitzStreak} (best {blitzBest}
                    {blitzSolved > 0 ? `, avg ${(blitzTotalMs / blitzSolved / 1000).toFixed(1)}s` : ''})
                  </span>
                </div>
                <div className="progress-meter" style={{ width: '100%' }}>
                  <div
                    className={`progress-meter__bar ${
                      blitzMsLeft <= 1500 ? 'progress-meter__bar--weak' : blitzMsLeft <= 2800 ? 'progress-meter__bar--learning' : ''
                    }`}
                    style={{ transform: `scaleX(${blitzMsLeft / BLITZ_LIMIT_MS})` }}
                  />
                </div>
              </div>
            )}

            <div className="board-stage">
              <EvalBar
                evalWhiteCp={evalWhiteCp}
                mateWhite={evalMateWhite}
                orientation={orientation}
                visible={evalVisible}
                analyzing={analyzing}
              />
              <ChessBoard
                fen={activeFen}
                orientation={orientation}
                interactive={!checkingMove && !isLookingBack && (!cardCompleted || Boolean(surprise?.active && !surprise.answered))}
                premoveEnabled={!isLookingBack && (!cardCompleted || Boolean(surprise?.active && !surprise.answered))}
                allowedColor={currentCard.openingSide === 'white' ? 'w' : 'b'}
                arrows={arrows}
                highlights={highlights}
                lastMoveUci={lastMoveUci}
                onMove={handleBoardMove}
                ariaLabel={`${currentCard.openingName} training board`}
              />
            </div>

            <div className="board-toolbar">
              <div className="meta-row">
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => setFlipped((f) => !f)}
                  title="Flip board (F)"
                >
                  <FlipVertical2 size={14} aria-hidden="true" />
                  <span>Flip</span>
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => setupCard(currentCard, true)}
                  title="Restart this position"
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Replay</span>
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={displayedIndex <= 0 || Boolean(surprise?.active)}
                  onClick={goBackMove}
                  aria-label="Step back one move"
                  title="Previous move (Left Arrow)"
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={Boolean(surprise?.active) || displayedIndex >= maxViewableIndex}
                  onClick={goForwardMove}
                  aria-label="Step forward one move"
                  title="Next move (Right Arrow)"
                >
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
                {isLookingBack && (
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    onClick={() => setViewIndex(null)}
                    title="Return to active turn (End)"
                  >
                    <span>Your turn</span>
                  </button>
                )}
              </div>

              <span className="tabular" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                Card {cardIndex + 1} of {queue.length}
                {sessionReviewed > 0 ? ` — ${sessionClean}/${sessionReviewed} clean` : ''}
              </span>
            </div>
          </div>

          <aside className="study-panel" aria-label="Training details and feedback">
            <div className="study-section">
              <div className="study-section__head">
                <h2 className="study-section__title">{currentCard.openingName}</h2>
                <span className="tag mono">{currentCard.eco}</span>
              </div>

              <div className="meta-row">
                <span className="tag">
                  Play as {currentCard.openingSide === 'white' ? 'White' : 'Black'}
                </span>
                <span className="tag">{activeVariationLabel}</span>
                {currentCard.node.isTrap && <span className="tag tag--error">Sharp trap</span>}
                <span className="tag tabular">Mastery {currentCard.masteryScore}%</span>
              </div>

              {fallbackNotice && mode === 'review' && (
                <div className="alert-banner alert-banner--info">
                  No cards are overdue right now, so new opening positions were queued automatically.
                </div>
              )}

              {/* Lead-in Move Strip */}
              <div className="move-strip" aria-label="Opening move sequence">
                {(surprise?.active ? surprise.leadInSans : currentCard.pathFromRoot.map((n) => n.san)).map(
                  (san, idx) => {
                    const ply = idx + 1;
                    const moveNum = Math.ceil(ply / 2);
                    const isHiddenTarget = !surprise?.active && idx >= currentCard.pathFromRoot.length - 1 && !cardCompleted && learnPhase !== 'guided';
                    if (isHiddenTarget) {
                      return (
                        <span key={idx} className="move-pill move-pill--target">
                          {ply % 2 === 1 ? `${moveNum}. ?` : '?'}
                        </span>
                      );
                    }
                    const isPlayableHistory = !surprise?.active && idx < maxViewableIndex;
                    if (!isPlayableHistory) {
                      return (
                        <span key={idx} className="move-pill">
                          {ply % 2 === 1 ? `${moveNum}.${san}` : san}
                        </span>
                      );
                    }
                    return (
                      <button
                        key={idx}
                        type="button"
                        className={`move-pill ${idx === displayedIndex - 1 ? 'move-pill--current' : ''}`}
                        onClick={() => jumpToMoveIndex(idx + 1)}
                      >
                        {ply % 2 === 1 ? `${moveNum}.${san}` : san}
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            {/* Active Prompt & Smart Feedback */}
            <div className="study-section">
              {isLookingBack ? (
                <div className="feedback-box feedback-box--warning">
                  <div className="feedback-box__headline">
                    <span>
                      Looking back at move {Math.max(1, Math.ceil(displayedIndex / 2))}
                    </span>
                    <button
                      type="button"
                      className="btn btn--sm btn--primary"
                      onClick={() => setViewIndex(null)}
                    >
                      Back to your turn
                    </button>
                  </div>
                  <p className="feedback-box__note">
                    {displayedIndex > 0 && currentCard.pathFromRoot[displayedIndex - 1]?.comment
                      ? currentCard.pathFromRoot[displayedIndex - 1].comment
                      : 'Press Right Arrow or click the latest move to return to your turn.'}
                  </p>
                </div>
              ) : surprise?.active ? (
                <div
                  className={`feedback-box ${
                    feedback?.tone === 'correct'
                      ? 'feedback-box--correct'
                      : feedback?.tone === 'error'
                        ? 'feedback-box--error'
                        : 'feedback-box--warning'
                  }`}
                >
                  <div className="feedback-box__headline">
                    <span>{feedback?.headline}</span>
                    <Sparkles size={16} aria-hidden="true" />
                  </div>
                  <p className="feedback-box__note">{feedback?.detail}</p>
                  {checkingMove && <p className="feedback-box__note">Stockfish 18 evaluating your move…</p>}
                </div>
              ) : feedback ? (
                <div
                  className={`feedback-box ${
                    feedback.tone === 'correct'
                      ? 'feedback-box--correct'
                      : feedback.tone === 'warning'
                        ? 'feedback-box--warning'
                        : feedback.tone === 'error'
                          ? 'feedback-box--error'
                          : ''
                  }`}
                >
                  <div className="feedback-box__headline">
                    <span>{feedback.headline}</span>
                    {checkingMove && <span style={{ fontSize: 'var(--text-xs)' }}>Checking…</span>}
                  </div>
                  <p className="feedback-box__note">{feedback.detail}</p>
                  {feedback.rationale && (
                    <p className="feedback-box__note" style={{ fontWeight: 500, color: 'var(--color-ink)' }}>
                      Idea: {feedback.rationale}
                    </p>
                  )}

                  {cardCompleted && feedback.reviewResult && (
                    <div className="srs-override-bar" aria-label="Override spaced repetition rating">
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)', marginRight: 4 }}>
                        Override interval:
                      </span>
                      {(
                        [
                          [1, 'Again'],
                          [2, 'Hard'],
                          [3, 'Good'],
                          [4, 'Easy'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`srs-rate-btn ${
                            feedback.reviewResult?.ratingUsed === val ? 'srs-rate-btn--selected' : ''
                          }`}
                          onClick={() => void handleManualOverride(val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="feedback-box">
                  <div className="feedback-box__headline">
                    <span>
                      {learnPhase === 'guided'
                        ? `Learn move ${Math.ceil(currentCard.node.ply / 2)}: follow the highlighted arrow (${currentCard.node.san})`
                        : `Your turn as ${currentCard.openingSide === 'white' ? 'White' : 'Black'}`}
                    </span>
                  </div>
                  <p className="feedback-box__note">
                    {learnPhase === 'guided'
                      ? currentCard.node.comment || 'Play the guided move once, then recall it from memory.'
                      : 'Play the trained repertoire move on the board. Right-click to draw study arrows.'}
                  </p>
                </div>
              )}

              {/* Primary Action Buttons */}
              <div className="toolbar-row">
                {!cardCompleted && !surprise?.active ? (
                  <>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setUsedHint(true);
                        setHintLevel(1);
                      }}
                    >
                      <Lightbulb size={15} aria-hidden="true" />
                      <span>Hint piece</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setUsedHint(true);
                        setMistakes((m) => Math.max(1, m));
                        setHintLevel(2);
                        setFeedback({
                          tone: 'warning',
                          headline: `Best move: ${expectedNode?.san ?? ''}`,
                          detail: 'Play the highlighted move on the board to reinforce it.',
                          rationale: expectedNode?.comment || undefined,
                        });
                      }}
                    >
                      <Eye size={15} aria-hidden="true" />
                      <span>Show best move</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => void handleNextCard()}
                      disabled={checkingMove}
                    >
                      <span>{checkingMove ? 'Preparing…' : 'Next position'}</span>
                    </button>
                    <button
                      type="button"
                      className={`btn ${inspectEngine ? 'icon-btn--active' : ''}`}
                      onClick={() => setInspectEngine((v) => !v)}
                    >
                      <Cpu size={15} aria-hidden="true" />
                      <span>{inspectEngine ? 'Hide Stockfish' : 'Inspect Stockfish'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn--walnut"
                      onClick={() =>
                        setSparring({
                          title: `${currentCard.openingName}`,
                          subtitle: `Sparring from ${activeVariationLabel}.`,
                          startFen: activeFen,
                          playerSide: currentCard.openingSide,
                        })
                      }
                    >
                      <Play size={15} aria-hidden="true" />
                      <span>Spar from here</span>
                    </button>
                  </>
                )}
              </div>

              {/* Post-move Engine Lines */}
              {inspectEngine && (cardCompleted || surprise?.answered) && (
                <div className="engine-lines" aria-label="Stockfish top lines">
                  {analyzing ? (
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                      Running {stockfish.getConfig().label} analysis…
                    </span>
                  ) : engineAnalysis?.lines.length ? (
                    <>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                        {engineAnalysis.engineLabel} (depth {engineAnalysis.depth})
                      </span>
                      {engineAnalysis.lines.map((line) => (
                        <div key={line.multipv} className="engine-line">
                          <span className="engine-line__score mono">
                            {formatEvalLabel(line.evalWhiteCp, line.mateWhite)}
                          </span>
                          <span className="engine-line__pv mono">{line.pvSan.join(' ')}</span>
                        </div>
                      ))}
                    </>
                  ) : null}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
