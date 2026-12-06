import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FlipVertical2,
  GraduationCap,
  Lightbulb,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
} from 'lucide-react';
import { ChessBoard, type BoardArrow, type SquareHighlight } from './ChessBoard';
import { SparringPane, type SparringConfig } from './SparringPane';
import { api } from '../lib/api';
import { boardAudio } from '../lib/sound';
import {
  extractOpeningLessons,
  type CourseOverviewItem,
  type OpeningLesson,
} from '../../../shared/src/lessons.js';
import { isPlayerMovePly } from '../../../shared/src/tree.js';
import type {
  CardProgress,
  ChessSide,
  MoveNode,
  OpeningSummary,
} from '../../../shared/src/types.js';

interface LearnViewProps {
  initialOpeningId?: string;
  initialLessonId?: string;
  onSyncUrl: (openingId: string, lessonId?: string) => void;
  onProgressUpdated: () => void;
  onOpenLedger: () => void;
}

type LessonPhase = 'brief' | 'guide' | 'guide_done' | 'recall' | 'repair' | 'part1_done' | 'complete';

interface AttemptTrack {
  nodeId: string;
  san: string;
  ply: number;
  comment: string;
  mistakes: number;
  usedHint: boolean;
  responseMs: number;
}

const START_FEN = new Chess().fen();

function moveTag(node: MoveNode): string {
  const num = Math.ceil(node.ply / 2);
  return node.ply % 2 === 1 ? `${num}.${node.san}` : `${num}...${node.san}`;
}

export const LearnView: React.FC<LearnViewProps> = ({
  initialOpeningId = '',
  initialLessonId = '',
  onSyncUrl,
  onProgressUpdated,
  onOpenLedger,
}) => {
  // Course Catalog State
  const [courses, setCourses] = useState<CourseOverviewItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [sideFilter, setSideFilter] = useState<'all' | ChessSide>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Selected Opening Course & Syllabus State
  const [selectedOpeningId, setSelectedOpeningId] = useState<string>(initialOpeningId);
  const [activeOpening, setActiveOpening] = useState<OpeningSummary | null>(null);
  const [openingNodes, setOpeningNodes] = useState<MoveNode[]>([]);
  const [progressMap, setProgressMap] = useState<Map<string, CardProgress>>(new Map());
  const [syllabusLoading, setSyllabusLoading] = useState<boolean>(false);

  // Active Lesson State
  const [activeLessonId, setActiveLessonId] = useState<string>(initialLessonId);
  const [phase, setPhase] = useState<LessonPhase>('brief');
  const [partIndex, setPartIndex] = useState<number>(0);
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  const [flipped, setFlipped] = useState<boolean>(false);
  const [jumpToBranchRecall, setJumpToBranchRecall] = useState<boolean>(false);

  // Preview Animation in Brief
  const [isPreviewing, setIsPreviewing] = useState<boolean>(false);
  const [previewIndex, setPreviewIndex] = useState<number>(0);

  // Recall Tracking & Feedback
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [flashWrongSq, setFlashWrongSq] = useState<string | null>(null);
  const [curMoveMistakes, setCurMoveMistakes] = useState<number>(0);
  const [curMoveUsedHint, setCurMoveUsedHint] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    tone: 'neutral' | 'correct' | 'warning' | 'error';
    headline: string;
    detail: string;
  } | null>(null);
  const [prefixBanner, setPrefixBanner] = useState<string | null>(null);

  // Accumulated move attempts across the lesson (committed on completion)
  const [attemptsMap, setAttemptsMap] = useState<Map<string, AttemptTrack>>(new Map());
  const [passStumbles, setPassStumbles] = useState<AttemptTrack[]>([]);
  const [savingCompletion, setSavingCompletion] = useState<boolean>(false);
  const [sparring, setSparring] = useState<SparringConfig | null>(null);
  const [completionSummary, setCompletionSummary] = useState<{
    newlyLearnedCount: number;
    updatedCount: number;
    cleanPass: boolean;
  } | null>(null);

  const timersRef = useRef<number[]>([]);
  const moveStartRef = useRef<number>(Date.now());

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  // Sync external URL navigation (e.g., Opening Record -> Learn)
  useEffect(() => {
    setSelectedOpeningId(initialOpeningId);
    setActiveLessonId(initialLessonId);
  }, [initialOpeningId, initialLessonId]);

  // Load course catalog
  const loadCourses = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const res = await api.getCourses();
      setCourses(res.courses);
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Could not load opening courses');
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  // Load opening tree when an opening course is selected
  const loadOpeningCourse = useCallback(async (openingId: string) => {
    if (!openingId) {
      setActiveOpening(null);
      setOpeningNodes([]);
      setProgressMap(new Map());
      return;
    }
    setSyllabusLoading(true);
    try {
      const res = await api.getOpeningTree(openingId);
      setActiveOpening(res.opening);
      setOpeningNodes(res.nodes);
      setProgressMap(new Map(Object.entries(res.progress)));
    } finally {
      setSyllabusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOpeningCourse(selectedOpeningId);
  }, [selectedOpeningId, loadOpeningCourse]);

  const lessons = useMemo<OpeningLesson[]>(() => {
    if (!activeOpening) return [];
    return extractOpeningLessons(activeOpening, openingNodes, progressMap);
  }, [activeOpening, openingNodes, progressMap]);

  const activeLesson = useMemo<OpeningLesson | null>(
    () => (activeLessonId ? lessons.find((l) => l.id === activeLessonId) ?? null : null),
    [lessons, activeLessonId]
  );

  const recommendedLesson = useMemo<OpeningLesson | null>(
    () => lessons.find((l) => l.status !== 'completed') ?? lessons[0] ?? null,
    [lessons]
  );

  const activePart = activeLesson ? activeLesson.parts[partIndex] ?? activeLesson.parts[0] : null;

  // Reset lesson state cleanly whenever user enters a lesson
  const enterLessonBrief = useCallback(
    (lesson: OpeningLesson) => {
      clearTimers();
      setActiveLessonId(lesson.id);
      setPhase('brief');
      setPartIndex(0);
      setIsPreviewing(false);
      // Show the defining branch position or end of brief preview
      const initialPreview = lesson.branchIndex > 0 ? Math.min(lesson.nodes.length, lesson.branchIndex + 1) : 0;
      setPreviewIndex(initialPreview);
      setStepIndex(0);
      setViewIndex(null);
      setFlipped(false);
      setJumpToBranchRecall(false);
      setHintLevel(0);
      setFeedback(null);
      setPrefixBanner(null);
      setAttemptsMap(new Map());
      setPassStumbles([]);
      setCompletionSummary(null);
      onSyncUrl(lesson.openingId, lesson.id);
    },
    [clearTimers, onSyncUrl]
  );

  // If URL specifies a lessonId on load, initialize brief once lessons load
  const initializedLessonRef = useRef<string>('');
  useEffect(() => {
    if (activeLesson && initializedLessonRef.current !== activeLesson.id) {
      initializedLessonRef.current = activeLesson.id;
      enterLessonBrief(activeLesson);
    }
    if (!activeLesson) {
      initializedLessonRef.current = '';
    }
  }, [activeLesson, enterLessonBrief]);

  // Animated "Watch preview" playback in Brief
  useEffect(() => {
    if (!isPreviewing || !activeLesson) return;
    if (previewIndex >= activeLesson.nodes.length) {
      setIsPreviewing(false);
      return;
    }
    const id = window.setTimeout(() => {
      setPreviewIndex((prev) => {
        const next = prev + 1;
        boardAudio.playMove(false);
        return next;
      });
    }, 680);
    return () => window.clearTimeout(id);
  }, [isPreviewing, previewIndex, activeLesson]);

  // Helper: advance through opponent moves automatically in Guide or Recall
  const stepUntilPlayerTurn = useCallback(
    (
      lesson: OpeningLesson,
      side: ChessSide,
      fromIndex: number,
      endIndex: number,
      onReachedEnd: () => void,
      onLandedOnPlayer: (idx: number) => void,
      delayMs = 360
    ) => {
      if (fromIndex >= endIndex) {
        onReachedEnd();
        return;
      }
      const nextNode = lesson.nodes[fromIndex];
      if (!nextNode) {
        onReachedEnd();
        return;
      }
      if (isPlayerMovePly(nextNode.ply, side)) {
        moveStartRef.current = Date.now();
        onLandedOnPlayer(fromIndex);
        return;
      }
      // Opponent's move: animate smoothly
      scheduleTimer(() => {
        boardAudio.playMove(false);
        const afterOpp = fromIndex + 1;
        setStepIndex(afterOpp);
        if (afterOpp >= endIndex) {
          onReachedEnd();
        } else {
          stepUntilPlayerTurn(lesson, side, afterOpp, endIndex, onReachedEnd, onLandedOnPlayer, delayMs);
        }
      }, delayMs);
    },
    [scheduleTimer]
  );

  // Start Guided Walkthrough for a given part (with Smart Shared-Prefix auto-play!)
  const startGuidedPart = useCallback(
    (pIdx: number) => {
      if (!activeLesson || !activeOpening) return;
      const part = activeLesson.parts[pIdx];
      if (!part) return;

      clearTimers();
      setIsPreviewing(false);
      setPartIndex(pIdx);
      setPhase('guide');
      setViewIndex(null);
      setHintLevel(0);
      setFeedback(null);
      setPrefixBanner(null);

      const startIdx = part.guideStartIndex;
      const endIdx = part.endIndex;

      // Smart prefix handling on Lesson 2+ Part 1: animate already-learned trunk to the branch point
      if (pIdx === 0 && startIdx > 0) {
        setStepIndex(0);
        setPrefixBanner(
          `Fast-forwarding ${Math.ceil(startIdx / 2)} learned trunk moves to the branch point…`
        );

        let cur = 0;
        const stepTrunk = () => {
          cur += 1;
          boardAudio.playMove(false);
          setStepIndex(cur);
          if (cur < startIdx) {
            scheduleTimer(stepTrunk, 260);
          } else {
            const branchNode = activeLesson.nodes[activeLesson.branchIndex];
            const branchText = branchNode
              ? `Branch point: ${moveTag(branchNode)} (${activeLesson.title})`
              : `Entering ${activeLesson.title}`;
            setPrefixBanner(branchText);
            stepUntilPlayerTurn(
              activeLesson,
              activeOpening.side,
              startIdx,
              endIdx,
              () => setPhase('guide_done'),
              () => undefined,
              420
            );
          }
        };
        scheduleTimer(stepTrunk, 260);
        return;
      }

      // Standard start (move 1 for Part 1, or splitIndex for Part 2)
      setStepIndex(startIdx);
      stepUntilPlayerTurn(
        activeLesson,
        activeOpening.side,
        startIdx,
        endIdx,
        () => setPhase('guide_done'),
        () => undefined,
        360
      );
    },
    [activeLesson, activeOpening, clearTimers, scheduleTimer, stepUntilPlayerTurn]
  );

  // Commit lesson completion to SQLite SRS
  const commitLessonToSrs = useCallback(
    async (finalAttempts: Map<string, AttemptTrack>, cleanPass: boolean) => {
      if (!activeLesson || !activeOpening) return;
      setSavingCompletion(true);
      try {
        // Ensure every trainable move in this lesson is recorded (fallback clean if skipped trunk)
        const payloadAttempts = activeLesson.nodes
          .filter((n) => isPlayerMovePly(n.ply, activeOpening.side))
          .map((n) => {
            const rec = finalAttempts.get(n.id);
            return {
              nodeId: n.id,
              mistakes: rec?.mistakes ?? 0,
              usedHint: rec?.usedHint ?? false,
              playedAlternative: false,
              responseMs: rec?.responseMs ?? 3200,
            };
          });

        const res = await api.completeLesson({
          openingId: activeOpening.id,
          attempts: payloadAttempts,
        });

        setCompletionSummary({
          newlyLearnedCount: res.newlyLearnedCount,
          updatedCount: res.updatedCount,
          cleanPass,
        });
        setPhase('complete');
        boardAudio.playCorrect();
        await Promise.all([loadOpeningCourse(activeOpening.id), loadCourses()]);
        onProgressUpdated();
      } catch (err) {
        setFeedback({
          tone: 'error',
          headline: 'Could not save lesson progress',
          detail: err instanceof Error ? err.message : 'Please try again.',
        });
      } finally {
        setSavingCompletion(false);
      }
    },
    [activeLesson, activeOpening, loadOpeningCourse, loadCourses, onProgressUpdated]
  );

  // Start Recall Phase for a given part
  const startRecallPart = useCallback(
    (pIdx: number, useBranchJump?: boolean) => {
      if (!activeLesson || !activeOpening) return;
      const part = activeLesson.parts[pIdx];
      if (!part) return;

      clearTimers();
      setIsPreviewing(false);
      setPartIndex(pIdx);
      setPhase('recall');
      setViewIndex(null);
      setHintLevel(0);
      setCurMoveMistakes(0);
      setCurMoveUsedHint(false);
      setPassStumbles([]);
      setPrefixBanner(null);

      const jumpActive = useBranchJump ?? jumpToBranchRecall;
      const recallStart =
        jumpActive && activeLesson.branchIndex > 0 ? activeLesson.branchIndex : part.recallStartIndex;

      setFeedback({
        tone: 'neutral',
        headline:
          pIdx === 1
            ? 'Full connected recall: play the entire line from memory'
            : activeLesson.parts.length > 1
              ? 'Part 1 recall: play moves 1 to 6 from memory'
              : 'Recall from memory: play the variation without arrows',
        detail: 'Opponent replies play automatically after each correct move.',
      });

      if (recallStart > 0) {
        // Fast-step trunk to branch point
        setStepIndex(0);
        let cur = 0;
        const stepTrunk = () => {
          cur += 1;
          boardAudio.playMove(false);
          setStepIndex(cur);
          if (cur < recallStart) {
            scheduleTimer(stepTrunk, 200);
          } else {
            stepUntilPlayerTurn(
              activeLesson,
              activeOpening.side,
              recallStart,
              part.endIndex,
              () => undefined,
              () => undefined,
              320
            );
          }
        };
        scheduleTimer(stepTrunk, 200);
        return;
      }

      setStepIndex(0);
      stepUntilPlayerTurn(
        activeLesson,
        activeOpening.side,
        0,
        part.endIndex,
        () => undefined,
        () => undefined,
        360
      );
    },
    [activeLesson, activeOpening, clearTimers, jumpToBranchRecall, scheduleTimer, stepUntilPlayerTurn]
  );

  const finishRecallPass = useCallback(
    (stumblesInPass: AttemptTrack[], updatedAttempts: Map<string, AttemptTrack>) => {
      if (!activeLesson) return;
      if (stumblesInPass.length > 0) {
        setPassStumbles(stumblesInPass);
        setPhase('repair');
        return;
      }

      // Clean pass! Advance to Part 2 or Complete Lesson
      if (partIndex + 1 < activeLesson.parts.length) {
        setPhase('part1_done');
        boardAudio.playCorrect();
      } else {
        void commitLessonToSrs(updatedAttempts, true);
      }
    },
    [activeLesson, partIndex, commitLessonToSrs]
  );

  const handleBoardMove = (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    if (!activeLesson || !activeOpening || !activePart) return;
    if (phase !== 'guide' && phase !== 'recall') return;

    const expectedNode = activeLesson.nodes[stepIndex];
    if (!expectedNode || !isPlayerMovePly(expectedNode.ply, activeOpening.side)) return;

    const uci = `${from}${to}${promotion ?? ''}`;
    const chess = new Chess(expectedNode.fenBefore);
    const played = chess.move({ from, to, promotion });
    if (!played) return;

    // GUIDED WALKTHROUGH MODE
    if (phase === 'guide') {
      if (uci !== expectedNode.uci) {
        boardAudio.playMistake();
        setFlashWrongSq(to);
        scheduleTimer(() => setFlashWrongSq(null), 550);
        setFeedback({
          tone: 'warning',
          headline: `Follow the guide arrow: ${moveTag(expectedNode)}`,
          detail: expectedNode.comment || 'Play the highlighted move to continue the walkthrough.',
        });
        return;
      }

      boardAudio.playMove(Boolean(played.captured));
      setFeedback({
        tone: 'correct',
        headline: `Played ${moveTag(expectedNode)}${expectedNode.nag ?? ''}`,
        detail: expectedNode.comment || 'Standard theoretical continuation.',
      });

      const nextIdx = stepIndex + 1;
      setStepIndex(nextIdx);
      setViewIndex(null);
      stepUntilPlayerTurn(
        activeLesson,
        activeOpening.side,
        nextIdx,
        activePart.endIndex,
        () => {
          boardAudio.playCorrect();
          setPhase('guide_done');
        },
        () => undefined,
        420
      );
      return;
    }

    // ACTIVE RECALL MODE
    if (uci === expectedNode.uci) {
      boardAudio.playMove(Boolean(played.captured));
      const elapsed = Math.max(400, Date.now() - moveStartRef.current);

      const attemptEntry: AttemptTrack = {
        nodeId: expectedNode.id,
        san: expectedNode.san,
        ply: expectedNode.ply,
        comment: expectedNode.comment,
        mistakes: curMoveMistakes,
        usedHint: curMoveUsedHint,
        responseMs: elapsed,
      };

      const nextAttemptsMap = new Map(attemptsMap);
      nextAttemptsMap.set(expectedNode.id, attemptEntry);
      setAttemptsMap(nextAttemptsMap);

      const nextStumbles =
        curMoveMistakes > 0 || curMoveUsedHint
          ? [...passStumbles, attemptEntry]
          : passStumbles;
      setPassStumbles(nextStumbles);

      setCurMoveMistakes(0);
      setCurMoveUsedHint(false);
      setHintLevel(0);
      setFeedback({
        tone: 'correct',
        headline: `Correct: ${moveTag(expectedNode)}${expectedNode.nag ?? ''}`,
        detail: expectedNode.comment || 'Spot on. Continuing the line…',
      });

      const nextIdx = stepIndex + 1;
      setStepIndex(nextIdx);
      setViewIndex(null);

      stepUntilPlayerTurn(
        activeLesson,
        activeOpening.side,
        nextIdx,
        activePart.endIndex,
        () => finishRecallPass(nextStumbles, nextAttemptsMap),
        () => undefined,
        360
      );
      return;
    }

    // Wrong move during Recall
    boardAudio.playMistake();
    const nextMistakes = curMoveMistakes + 1;
    setCurMoveMistakes(nextMistakes);
    setFlashWrongSq(to);
    scheduleTimer(() => setFlashWrongSq(null), 600);

    if (nextMistakes >= 2) {
      setHintLevel(2);
      setFeedback({
        tone: 'error',
        headline: `Not ${played.san}: the lesson move is ${moveTag(expectedNode)}`,
        detail: expectedNode.comment || 'Play the highlighted move to continue this recall pass.',
      });
    } else {
      setHintLevel(1);
      setFeedback({
        tone: 'error',
        headline: `Not quite (${played.san})`,
        detail: 'Try again: the piece to move is highlighted in gold, or tap "Show move".',
      });
    }
  };

  // Board display properties & safe lookback cursor for active lesson
  const maxViewableIndex = useMemo(() => {
    if (!activeLesson || !activePart) return 0;
    if (phase === 'brief') return activeLesson.nodes.length;
    if (phase === 'complete') return activeLesson.nodes.length;
    if (phase === 'guide_done' || phase === 'part1_done' || phase === 'repair') {
      return activePart.endIndex;
    }
    // During active guide or recall, only allow looking up to already-reached stepIndex
    return stepIndex;
  }, [activeLesson, activePart, phase, stepIndex]);

  const displayedIndex =
    phase === 'brief'
      ? previewIndex
      : viewIndex !== null
        ? Math.min(viewIndex, maxViewableIndex)
        : stepIndex;

  const isLookingBack = Boolean(
    activeLesson &&
      (phase === 'guide' || phase === 'recall') &&
      viewIndex !== null &&
      viewIndex < stepIndex
  );

  const goBackMove = useCallback(() => {
    if (!activeLesson) return;
    if (phase === 'brief') {
      setIsPreviewing(false);
      setPreviewIndex((p) => Math.max(0, p - 1));
      return;
    }
    const cur = viewIndex !== null ? Math.min(viewIndex, maxViewableIndex) : stepIndex;
    if (cur > 0) {
      setViewIndex(cur - 1);
    }
  }, [activeLesson, phase, viewIndex, maxViewableIndex, stepIndex]);

  const goForwardMove = useCallback(() => {
    if (!activeLesson) return;
    if (phase === 'brief') {
      setIsPreviewing(false);
      setPreviewIndex((p) => Math.min(activeLesson.nodes.length, p + 1));
      return;
    }
    const cur = viewIndex !== null ? Math.min(viewIndex, maxViewableIndex) : stepIndex;
    if (cur < maxViewableIndex) {
      const next = cur + 1;
      setViewIndex(next === stepIndex && (phase === 'guide' || phase === 'recall') ? null : next);
    }
  }, [activeLesson, phase, viewIndex, maxViewableIndex, stepIndex]);

  const jumpToMoveIndex = useCallback(
    (targetIdx: number) => {
      if (!activeLesson) return;
      if (phase === 'brief') {
        setIsPreviewing(false);
        setPreviewIndex(Math.max(0, Math.min(activeLesson.nodes.length, targetIdx)));
        return;
      }
      const clamped = Math.max(0, Math.min(maxViewableIndex, targetIdx));
      setViewIndex(clamped === stepIndex && (phase === 'guide' || phase === 'recall') ? null : clamped);
    },
    [activeLesson, phase, maxViewableIndex, stepIndex]
  );

  // Keyboard arrow navigation inside an active lesson
  useEffect(() => {
    if (!activeLesson || sparring) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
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
      } else if (e.key === 'f' || e.key === 'F') {
        setFlipped((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLesson, sparring, goBackMove, goForwardMove, jumpToMoveIndex, maxViewableIndex]);

  const boardFen = useMemo(() => {
    if (!activeLesson) return START_FEN;
    if (displayedIndex <= 0) return START_FEN;
    const node = activeLesson.nodes[Math.min(displayedIndex - 1, activeLesson.nodes.length - 1)];
    return node?.fenAfter ?? START_FEN;
  }, [activeLesson, displayedIndex]);

  const lastMoveUci = useMemo(() => {
    if (!activeLesson || displayedIndex <= 0) return null;
    const node = activeLesson.nodes[Math.min(displayedIndex - 1, activeLesson.nodes.length - 1)];
    return node?.uci ?? null;
  }, [activeLesson, displayedIndex]);

  const currentExpectedNode = useMemo<MoveNode | null>(() => {
    if (!activeLesson || !activeOpening || isLookingBack) return null;
    if (phase !== 'guide' && phase !== 'recall') return null;
    const n = activeLesson.nodes[stepIndex];
    if (!n || !isPlayerMovePly(n.ply, activeOpening.side)) return null;
    return n;
  }, [activeLesson, activeOpening, phase, stepIndex, isLookingBack]);

  const orientation = useMemo<'white' | 'black'>(() => {
    const base = activeOpening?.side ?? 'white';
    return flipped ? (base === 'white' ? 'black' : 'white') : base;
  }, [activeOpening?.side, flipped]);

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!currentExpectedNode) return [];
    if (phase === 'guide' || (phase === 'recall' && hintLevel === 2)) {
      return [
        {
          from: currentExpectedNode.uci.slice(0, 2),
          to: currentExpectedNode.uci.slice(2, 4),
          kind: 'best',
        },
      ];
    }
    return [];
  }, [currentExpectedNode, phase, hintLevel]);

  const highlights = useMemo<SquareHighlight[]>(() => {
    const list: SquareHighlight[] = [];
    if (phase === 'brief' && !isPreviewing && activeLesson) {
      for (const sq of activeLesson.conceptSquares) {
        list.push({ square: sq, kind: 'concept' });
      }
    }
    if (flashWrongSq) list.push({ square: flashWrongSq, kind: 'wrong' });
    if (phase === 'recall' && hintLevel === 1 && currentExpectedNode) {
      list.push({ square: currentExpectedNode.uci.slice(0, 2), kind: 'hint' });
    }
    return list;
  }, [phase, isPreviewing, activeLesson, flashWrongSq, hintLevel, currentExpectedNode]);

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return courses.filter((c) => {
      if (sideFilter !== 'all' && c.opening.side !== sideFilter) return false;
      if (
        q &&
        !c.opening.name.toLowerCase().includes(q) &&
        !c.opening.eco.toLowerCase().includes(q) &&
        !c.opening.family.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [courses, sideFilter, searchQuery]);

  // === OPTIONAL PLAY-OUT SPARRING PAST BOOK ===
  if (sparring) {
    return <SparringPane config={sparring} onExit={() => setSparring(null)} />;
  }

  // === SCREEN C: ACTIVE INTERACTIVE LESSON WORKBENCH ===
  if (activeOpening && activeLesson && activePart) {
    const nextLesson =
      lessons.find((l) => l.lessonNumber > activeLesson.lessonNumber && l.status !== 'completed') ??
      lessons.find((l) => l.lessonNumber === activeLesson.lessonNumber + 1) ??
      null;

    const previewNode =
      phase === 'brief' && previewIndex > 0 ? activeLesson.nodes[previewIndex - 1] : null;
    const inspectedNode =
      isLookingBack && displayedIndex > 0 ? activeLesson.nodes[displayedIndex - 1] : null;

    return (
      <div className="container">
        <div className="page-header">
          <div>
            <button
              type="button"
              className="btn btn--sm"
              style={{ marginBottom: 8 }}
              onClick={() => {
                clearTimers();
                setActiveLessonId('');
                onSyncUrl(activeOpening.id);
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back to {activeOpening.name} syllabus</span>
            </button>
            <h1 className="page-header__title">
              Lesson {activeLesson.lessonNumber}: {activeLesson.title}
            </h1>
            <p className="page-header__sub">
              {activeOpening.name} ({activeOpening.side === 'white' ? 'White' : 'Black'}){' '}
              ({activeLesson.totalMoves} moves, {activeLesson.parts.length === 2 ? '2 progressive parts' : '1 pass'})
            </p>
          </div>

          {/* Step Phase Stepper */}
          <div className="lesson-stepper" aria-label="Lesson progress steps">
            <span className={`step-pill ${phase === 'brief' ? 'step-pill--active' : 'step-pill--done'}`}>
              1. Brief
            </span>
            {activeLesson.parts.map((p, idx) => {
              const isGuideHere =
                partIndex === idx && (phase === 'guide' || phase === 'guide_done');
              const isRecallHere =
                partIndex === idx && (phase === 'recall' || phase === 'repair');
              const passedPart =
                phase === 'complete' ||
                partIndex > idx ||
                (partIndex === idx && phase === 'part1_done');
              return (
                <React.Fragment key={p.partNumber}>
                  <span
                    className={`step-pill ${
                      isGuideHere
                        ? 'step-pill--active'
                        : passedPart || isRecallHere
                          ? 'step-pill--done'
                          : ''
                    }`}
                  >
                    {activeLesson.parts.length > 1 ? `P${p.partNumber} Guide` : '2. Guide'}
                  </span>
                  <span
                    className={`step-pill ${
                      isRecallHere
                        ? 'step-pill--active'
                        : passedPart
                          ? 'step-pill--done'
                          : ''
                    }`}
                  >
                    {activeLesson.parts.length > 1 ? `P${p.partNumber} Recall` : '3. Recall'}
                  </span>
                </React.Fragment>
              );
            })}
            <span className={`step-pill ${phase === 'complete' ? 'step-pill--active' : ''}`}>
              Done
            </span>
          </div>
        </div>

        <div className="workbench">
          <div className="board-column">
            <div className="board-stage">
              <ChessBoard
                fen={boardFen}
                orientation={orientation}
                interactive={Boolean(currentExpectedNode)}
                premoveEnabled={!isLookingBack && (phase === 'guide' || phase === 'recall' || phase === 'repair')}
                allowedColor={activeOpening.side === 'white' ? 'w' : 'b'}
                arrows={arrows}
                highlights={highlights}
                lastMoveUci={lastMoveUci}
                onMove={handleBoardMove}
                ariaLabel={`${activeLesson.title} guided lesson chessboard`}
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
                  disabled={displayedIndex <= 0}
                  onClick={goBackMove}
                  aria-label="Previous move"
                  title="Previous move (Left Arrow)"
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={displayedIndex >= maxViewableIndex}
                  onClick={goForwardMove}
                  aria-label="Next move"
                  title="Next move (Right Arrow)"
                >
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
                {isLookingBack && (
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    onClick={() => setViewIndex(null)}
                    title="Return to active move (End)"
                  >
                    <span>Live move</span>
                  </button>
                )}
                {phase !== 'brief' && phase !== 'complete' && (
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() =>
                      phase === 'guide' || phase === 'guide_done'
                        ? startGuidedPart(partIndex)
                        : startRecallPart(partIndex)
                    }
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    <span>Restart step</span>
                  </button>
                )}
              </div>
              <span className="tabular" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                Move {Math.max(1, Math.ceil(displayedIndex / 2))} of {activeLesson.totalMoves}
              </span>
            </div>
          </div>

          <aside className="study-panel" aria-label="Lesson guide and controls">
            {/* PHASE: BRIEF */}
            {phase === 'brief' && (
              <>
                <div className="study-section">
                  <div className="study-section__head">
                    <h2 className="study-section__title">Lesson brief</h2>
                    <span className={`tag ${activeLesson.isTrap ? 'tag--error' : 'tag--sharp'}`}>
                      {activeLesson.kind}
                    </span>
                  </div>

                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink)' }}>
                    {activeLesson.goalSummary}
                  </p>

                  {activeLesson.planBullets.length > 0 && (
                    <ul className="plan-list" aria-label="Key strategic plans">
                      {activeLesson.planBullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  )}

                  {activeLesson.triggerMoveLabel && (
                    <div className="alert-banner alert-banner--info">
                      Branch trigger: <span className="mono">{activeLesson.triggerMoveLabel}</span>.{' '}
                      {activeLesson.knownPrefixIndex > 0
                        ? 'Your already-learned trunk moves will auto-play straight to this deviation during the walkthrough.'
                        : 'You will walk through from move 1 into this variation.'}
                    </div>
                  )}

                  {activeLesson.parts.length === 2 && (
                    <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                      Progressive 2-part lesson: learn and recall {activeLesson.parts[0].moveRangeLabel}, then learn {activeLesson.parts[1].moveRangeLabel} and connect the whole line.
                    </p>
                  )}

                  {previewNode && (
                    <div className="feedback-box">
                      <div className="feedback-box__headline">
                        <span className="mono">
                          {isPreviewing ? 'Previewing' : 'Move'} {moveTag(previewNode)}
                          {previewNode.nag ?? ''}
                        </span>
                      </div>
                      <p className="feedback-box__note">
                        {previewNode.comment || 'Standard theoretical move.'}
                      </p>
                    </div>
                  )}

                  <div className="move-strip" aria-label="Full variation preview">
                    {activeLesson.nodes.map((n, idx) => (
                      <button
                        key={n.id}
                        type="button"
                        className={`move-pill ${idx === previewIndex - 1 ? 'move-pill--current' : ''}`}
                        onClick={() => {
                          setIsPreviewing(false);
                          setPreviewIndex(idx + 1);
                        }}
                      >
                        {n.ply % 2 === 1 ? `${Math.ceil(n.ply / 2)}.${n.san}` : n.san}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="study-section">
                  <div className="toolbar-row">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => startGuidedPart(0)}
                    >
                      <Play size={15} aria-hidden="true" />
                      <span>Start guided walkthrough</span>
                    </button>

                    <button
                      type="button"
                      className="btn btn--walnut"
                      onClick={() => {
                        if (isPreviewing) {
                          setIsPreviewing(false);
                        } else {
                          setPreviewIndex(0);
                          setIsPreviewing(true);
                        }
                      }}
                    >
                      {isPreviewing ? <Square size={14} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                      <span>{isPreviewing ? 'Stop preview' : 'Watch preview'}</span>
                    </button>

                    <button
                      type="button"
                      className="btn"
                      onClick={() => startRecallPart(0)}
                    >
                      <span>Skip to recall</span>
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* PHASE: GUIDED WALKTHROUGH */}
            {phase === 'guide' && (
              <>
                <div className="study-section">
                  <div className="study-section__head">
                    <h2 className="study-section__title">{activePart.label}: Guided walkthrough</h2>
                    <span className="tag">{activePart.moveRangeLabel}</span>
                  </div>

                  {prefixBanner && (
                    <div className="alert-banner alert-banner--info">{prefixBanner}</div>
                  )}

                  {isLookingBack ? (
                    <div className="feedback-box feedback-box--warning">
                      <div className="feedback-box__headline">
                        <span>
                          Reviewing {inspectedNode ? moveTag(inspectedNode) : 'starting position'}
                        </span>
                        <button
                          type="button"
                          className="btn btn--sm btn--primary"
                          onClick={() => setViewIndex(null)}
                        >
                          Back to live move
                        </button>
                      </div>
                      <p className="feedback-box__note">
                        {inspectedNode?.comment || 'Use Left / Right arrow keys or click any move below to step through the line.'}
                      </p>
                    </div>
                  ) : currentExpectedNode ? (
                    <div className="feedback-box feedback-box--correct">
                      <div className="feedback-box__headline">
                        <span>
                          Play <span className="mono">{moveTag(currentExpectedNode)}{currentExpectedNode.nag ?? ''}</span>
                        </span>
                        <span className="tag">Guided arrow</span>
                      </div>
                      <p className="feedback-box__note" style={{ color: 'var(--color-ink)' }}>
                        {currentExpectedNode.comment ||
                          'Follow the green arrow on the board to build the move pattern.'}
                      </p>
                    </div>
                  ) : (
                    <div className="feedback-box">
                      <div className="feedback-box__headline">
                        <span>Opponent responding…</span>
                      </div>
                      <p className="feedback-box__note">
                        Watch the opponent move carefully before your next reply.
                      </p>
                    </div>
                  )}

                  {feedback && feedback.tone === 'warning' && (
                    <div className="alert-banner alert-banner--warning">{feedback.headline}</div>
                  )}

                  <div className="move-strip" aria-label="Walkthrough progress">
                    {activeLesson.nodes.slice(0, activePart.endIndex).map((n, idx) => {
                      const canJump = idx < stepIndex;
                      const isCurrentView = idx === displayedIndex - 1;
                      const isLiveTarget = idx === stepIndex;
                      if (!canJump) {
                        return (
                          <span
                            key={n.id}
                            className={`move-pill ${isLiveTarget ? 'move-pill--target' : ''}`}
                          >
                            {n.ply % 2 === 1 ? `${Math.ceil(n.ply / 2)}.${n.san}` : n.san}
                          </span>
                        );
                      }
                      return (
                        <button
                          key={n.id}
                          type="button"
                          className={`move-pill ${isCurrentView ? 'move-pill--current' : ''}`}
                          onClick={() => jumpToMoveIndex(idx + 1)}
                        >
                          {n.ply % 2 === 1 ? `${Math.ceil(n.ply / 2)}.${n.san}` : n.san}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="study-section">
                  <div className="toolbar-row">
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => startRecallPart(partIndex)}
                    >
                      Skip walkthrough to recall
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* PHASE: WALKTHROUGH COMPLETE -> READY FOR RECALL */}
            {phase === 'guide_done' && (
              <div className="study-section">
                <div className="feedback-box feedback-box--correct">
                  <div className="feedback-box__headline">
                    <span>{activePart.label} walkthrough complete</span>
                    <CheckCircle2 size={18} aria-hidden="true" />
                  </div>
                  <p className="feedback-box__note">
                    {partIndex === 1
                      ? 'Now connect everything: play the full variation from move 1 without guide arrows.'
                      : 'Now play this section back from memory with the guide arrows turned off.'}
                  </p>
                </div>

                <div className="move-strip" aria-label="Completed walkthrough moves">
                  {activeLesson.nodes.slice(0, activePart.endIndex).map((n, idx) => (
                    <button
                      key={n.id}
                      type="button"
                      className={`move-pill ${idx === displayedIndex - 1 ? 'move-pill--current' : ''}`}
                      onClick={() => jumpToMoveIndex(idx + 1)}
                    >
                      {n.ply % 2 === 1 ? `${Math.ceil(n.ply / 2)}.${n.san}` : n.san}
                    </button>
                  ))}
                </div>

                {activeLesson.branchIndex > 0 && (
                  <label className="switch-row">
                    <span>Jump straight to branch point ({activeLesson.triggerMoveLabel}) in recall</span>
                    <input
                      type="checkbox"
                      className="toggle-checkbox"
                      checked={jumpToBranchRecall}
                      onChange={(e) => setJumpToBranchRecall(e.target.checked)}
                    />
                  </label>
                )}

                <div className="toolbar-row">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => startRecallPart(partIndex)}
                  >
                    <Play size={15} aria-hidden="true" />
                    <span>{partIndex === 1 ? 'Start full-line recall' : 'Start recall from memory'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => startGuidedPart(partIndex)}
                  >
                    <span>Walk through again</span>
                  </button>
                </div>
              </div>
            )}

            {/* PHASE: ACTIVE RECALL */}
            {phase === 'recall' && (
              <>
                <div className="study-section">
                  <div className="study-section__head">
                    <h2 className="study-section__title">
                      {partIndex === 1 ? 'Full connected recall' : `${activePart.label}: Recall`}
                    </h2>
                    <span className="tag tag--learning">From memory</span>
                  </div>

                  {isLookingBack ? (
                    <div className="feedback-box feedback-box--warning">
                      <div className="feedback-box__headline">
                        <span>
                          Reviewing {inspectedNode ? moveTag(inspectedNode) : 'starting position'}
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
                        Step forward with Right Arrow or click the latest move to continue recalling.
                      </p>
                    </div>
                  ) : (
                    feedback && (
                      <div
                        className={`feedback-box ${
                          feedback.tone === 'correct'
                            ? 'feedback-box--correct'
                            : feedback.tone === 'error'
                              ? 'feedback-box--error'
                              : feedback.tone === 'warning'
                                ? 'feedback-box--warning'
                                : ''
                        }`}
                      >
                        <div className="feedback-box__headline">
                          <span>{feedback.headline}</span>
                        </div>
                        <p className="feedback-box__note">{feedback.detail}</p>
                      </div>
                    )
                  )}

                  <div className="move-strip" aria-label="Recalled moves so far">
                    {stepIndex === 0 ? (
                      <span style={{ color: 'var(--color-ink-muted)' }}>Play your opening move…</span>
                    ) : (
                      activeLesson.nodes.slice(0, stepIndex).map((n, idx) => (
                        <button
                          key={n.id}
                          type="button"
                          className={`move-pill ${idx === displayedIndex - 1 ? 'move-pill--current' : ''}`}
                          onClick={() => jumpToMoveIndex(idx + 1)}
                        >
                          {n.ply % 2 === 1 ? `${Math.ceil(n.ply / 2)}.${n.san}` : n.san}
                        </button>
                      ))
                    )}
                  </div>

                  <div className="toolbar-row">
                    <button
                      type="button"
                      className="btn"
                      disabled={!currentExpectedNode}
                      onClick={() => {
                        setCurMoveUsedHint(true);
                        setHintLevel(1);
                      }}
                    >
                      <Lightbulb size={15} aria-hidden="true" />
                      <span>Hint piece</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={!currentExpectedNode}
                      onClick={() => {
                        setCurMoveUsedHint(true);
                        setCurMoveMistakes((m) => Math.max(1, m));
                        setHintLevel(2);
                        if (currentExpectedNode) {
                          setFeedback({
                            tone: 'warning',
                            headline: `Move to play: ${moveTag(currentExpectedNode)}`,
                            detail: currentExpectedNode.comment || 'Play the highlighted move to continue.',
                          });
                        }
                      }}
                    >
                      <Eye size={15} aria-hidden="true" />
                      <span>Show move</span>
                    </button>
                  </div>
                </div>

                {activeLesson.branchIndex > 0 && (
                  <div className="study-section">
                    <label className="switch-row">
                      <span>Jump straight to branch point ({activeLesson.triggerMoveLabel})</span>
                      <input
                        type="checkbox"
                        className="toggle-checkbox"
                        checked={jumpToBranchRecall}
                        onChange={(e) => {
                          const nextVal = e.target.checked;
                          setJumpToBranchRecall(nextVal);
                          startRecallPart(partIndex, nextVal);
                        }}
                      />
                    </label>
                  </div>
                )}
              </>
            )}

            {/* PHASE: REPAIR & CONFIRM GATE */}
            {phase === 'repair' && (
              <div className="study-section">
                <div className="feedback-box feedback-box--warning">
                  <div className="feedback-box__headline">
                    <span>Almost locked in: {passStumbles.length} move{passStumbles.length === 1 ? '' : 's'} needed help</span>
                  </div>
                  <p className="feedback-box__note">
                    Run one quick clean confirmation pass to solidify these moves, or complete now and let spaced repetition resurface them in Review.
                  </p>
                </div>

                <div className="branch-tree" aria-label="Moves to reinforce">
                  {passStumbles.map((st) => (
                    <div key={st.nodeId} className="branch-item">
                      <div>
                        <div className="branch-item__name">
                          Move {Math.ceil(st.ply / 2)}: <span className="mono">{st.san}</span>
                        </div>
                        {st.comment && (
                          <div className="trouble-row__line">{st.comment}</div>
                        )}
                      </div>
                      <span className="tag tag--error">
                        {st.mistakes > 0 ? `${st.mistakes} miss${st.mistakes === 1 ? '' : 'es'}` : 'Hint used'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="toolbar-row">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => startRecallPart(partIndex)}
                    disabled={savingCompletion}
                  >
                    <RotateCcw size={15} aria-hidden="true" />
                    <span>Run clean confirmation pass</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={savingCompletion}
                    onClick={() => {
                      if (partIndex + 1 < activeLesson.parts.length) {
                        setPhase('part1_done');
                      } else {
                        void commitLessonToSrs(attemptsMap, false);
                      }
                    }}
                  >
                    <span>
                      {savingCompletion
                        ? 'Saving…'
                        : partIndex + 1 < activeLesson.parts.length
                          ? 'Continue to Part 2 anyway'
                          : 'Complete anyway & schedule in Review'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* PHASE: PART 1 DONE -> TRANSITION TO PART 2 */}
            {phase === 'part1_done' && activeLesson.parts[1] && (
              <div className="study-section">
                <div className="feedback-box feedback-box--correct">
                  <div className="feedback-box__headline">
                    <span>Part 1 locked in cleanly</span>
                    <CheckCircle2 size={18} aria-hidden="true" />
                  </div>
                  <p className="feedback-box__note">
                    Next up: {activeLesson.parts[1].label} ({activeLesson.parts[1].moveRangeLabel}). We will walk through the deep moves and then connect the full variation from move 1.
                  </p>
                </div>

                <div className="toolbar-row">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => startGuidedPart(1)}
                  >
                    <Play size={15} aria-hidden="true" />
                    <span>Continue to Part 2 walkthrough</span>
                  </button>
                </div>
              </div>
            )}

            {/* PHASE: LESSON COMPLETE */}
            {phase === 'complete' && (
              <div className="study-section">
                <div className="feedback-box feedback-box--correct">
                  <div className="feedback-box__headline">
                    <span>Lesson {activeLesson.lessonNumber} learned</span>
                    <CheckCircle2 size={18} aria-hidden="true" />
                  </div>
                  <p className="feedback-box__note">
                    {completionSummary
                      ? `${completionSummary.updatedCount} positions are now tracked in your spaced-repetition schedule (${completionSummary.newlyLearnedCount} newly added to your Opening Record).`
                      : 'All moves in this variation are now scheduled for spaced repetition.'}
                  </p>
                </div>

                <div className="move-strip" aria-label="Completed lesson moves">
                  {activeLesson.nodes.map((n, idx) => (
                    <button
                      key={n.id}
                      type="button"
                      className={`move-pill ${idx === displayedIndex - 1 ? 'move-pill--current' : ''}`}
                      onClick={() => jumpToMoveIndex(idx + 1)}
                    >
                      {n.ply % 2 === 1 ? `${Math.ceil(n.ply / 2)}.${n.san}` : n.san}
                    </button>
                  ))}
                </div>

                <div className="toolbar-row">
                  <button
                    type="button"
                    className="btn btn--walnut"
                    onClick={() => {
                      const lastNode = activeLesson.nodes[activeLesson.nodes.length - 1];
                      if (!lastNode) return;
                      setSparring({
                        title: `${activeOpening.name}: ${activeLesson.title}`,
                        subtitle: `Starting after move ${activeLesson.totalMoves}.`,
                        startFen: lastNode.fenAfter,
                        playerSide: activeOpening.side,
                        leadInSans: activeLesson.nodes.map((n) => n.san),
                      });
                    }}
                  >
                    <Play size={15} aria-hidden="true" />
                    <span>Spar past move {activeLesson.totalMoves}</span>
                  </button>
                  {nextLesson && (
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => enterLessonBrief(nextLesson)}
                    >
                      <Play size={15} aria-hidden="true" />
                      <span>
                        Next: Lesson {nextLesson.lessonNumber}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setActiveLessonId('');
                      onSyncUrl(activeOpening.id);
                    }}
                  >
                    <span>Back to syllabus</span>
                  </button>
                  <button type="button" className="btn" onClick={onOpenLedger}>
                    <BookOpen size={15} aria-hidden="true" />
                    <span>Opening record</span>
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    );
  }

  // === SCREEN B: COURSE SYLLABUS (Selected Opening -> Variation Lessons) ===
  if (selectedOpeningId) {
    const completedCount = lessons.filter((l) => l.status === 'completed').length;
    const coursePct = lessons.length > 0 ? Math.round((completedCount / lessons.length) * 100) : 0;

    return (
      <div className="container">
        <div className="page-header">
          <div>
            <button
              type="button"
              className="btn btn--sm"
              style={{ marginBottom: 8 }}
              onClick={() => {
                setSelectedOpeningId('');
                setActiveLessonId('');
                onSyncUrl('');
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>All opening courses</span>
            </button>
            <h1 className="page-header__title">
              {activeOpening ? activeOpening.name : 'Loading course…'}
            </h1>
            {activeOpening && (
              <p className="page-header__sub">
                <span className="mono">{activeOpening.eco}</span>{' '}
                {activeOpening.side === 'white' ? 'White repertoire' : 'Black repertoire'}:{' '}
                {activeOpening.description}
              </p>
            )}
          </div>

          {activeOpening && (
            <div className="meta-row">
              <span className="tag tabular">
                {completedCount} / {lessons.length} lessons learned
              </span>
              <span className="tag tag--sharp tabular">{coursePct}% complete</span>
            </div>
          )}
        </div>

        {syllabusLoading || !activeOpening ? (
          <div className="skeleton" style={{ height: 320 }} />
        ) : lessons.length === 0 ? (
          <div className="empty-state">
            <h3>No lines in this opening yet</h3>
            <p>
              Open this repertoire in the Repertoire studio to add moves on the board or import a PGN study first.
            </p>
          </div>
        ) : (
          <>
            {recommendedLesson && (
              <section className="recommended-banner" aria-label="Next recommended lesson">
                <div>
                  <div className="meta-row" style={{ marginBottom: 4 }}>
                    <span className="tag tag--sharp">Next recommended lesson</span>
                    <span className="tag">
                      Lesson {recommendedLesson.lessonNumber} of {lessons.length}
                    </span>
                    {recommendedLesson.parts.length === 2 && (
                      <span className="tag">2 progressive parts</span>
                    )}
                  </div>
                  <h2 style={{ fontSize: 'var(--text-lg)' }}>{recommendedLesson.title}</h2>
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-2)', marginTop: 4 }}>
                    {recommendedLesson.goalSummary}
                  </p>
                </div>

                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => enterLessonBrief(recommendedLesson)}
                >
                  <Play size={15} aria-hidden="true" />
                  <span>
                    {recommendedLesson.status === 'completed'
                      ? 'Practice again'
                      : `Start Lesson ${recommendedLesson.lessonNumber}`}
                  </span>
                </button>
              </section>
            )}

            <div className="lesson-list" aria-label="Course variation lessons">
              {lessons.map((lesson) => {
                const isNext = recommendedLesson?.id === lesson.id;
                return (
                  <div
                    key={lesson.id}
                    className={`lesson-row ${isNext ? 'lesson-row--recommended' : ''}`}
                  >
                    <div className="lesson-row__num tabular">{lesson.lessonNumber}</div>

                    <div className="lesson-row__body">
                      <div className="lesson-row__head">
                        <span className="lesson-row__title">{lesson.title}</span>
                        <span className={`tag ${lesson.isTrap ? 'tag--error' : lesson.isMainline ? 'tag--sharp' : ''}`}>
                          {lesson.kind}
                        </span>
                        {lesson.status === 'completed' && (
                          <span className="tag tag--mastered">Learned</span>
                        )}
                        {lesson.status === 'in_progress' && (
                          <span className="tag tag--learning">In progress</span>
                        )}
                      </div>
                      <div className="lesson-row__meta mono">
                        {lesson.triggerMoveLabel ? `Branch ${lesson.triggerMoveLabel}: ` : ''}
                        {lesson.triggerLinePreview}
                      </div>
                      <div className="lesson-row__sub tabular">
                        {lesson.totalMoves} moves
                        {lesson.parts.length === 2 ? ' (2 progressive parts)' : ''}
                        {`, ${lesson.learnedCount}/${lesson.trainableNodeIds.length} moves learned`}
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`btn btn--sm ${isNext ? 'btn--primary' : ''}`}
                      onClick={() => enterLessonBrief(lesson)}
                    >
                      <Play size={14} aria-hidden="true" />
                      <span>{lesson.status === 'completed' ? 'Replay' : 'Start'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
  }

  // === SCREEN A: OPENING COURSES CATALOG ===
  return (
    <div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-header__title">Learn an opening from scratch</h1>
          <p className="page-header__sub">
            Pick an opening course to walk through mainlines, sidelines, and sharp traps step by step, then lock them into spaced repetition.
          </p>
        </div>

        <div className="toolbar-row">
          <div className="segmented" role="group" aria-label="Filter courses by side">
            {(
              [
                ['all', 'All sides'],
                ['white', 'White'],
                ['black', 'Black'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`segmented__btn ${sideFilter === val ? 'segmented__btn--active' : ''}`}
                onClick={() => setSideFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>

          <input
            type="search"
            className="input"
            style={{ width: 220 }}
            placeholder="Search courses…"
            aria-label="Search opening courses"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {catalogLoading ? (
        <div className="course-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="skeleton" style={{ height: 196 }} />
          ))}
        </div>
      ) : catalogError ? (
        <div className="empty-state" role="alert">
          <h3>Could not load opening courses</h3>
          <p>{catalogError}</p>
          <button type="button" className="btn btn--primary" onClick={() => void loadCourses()}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : filteredCourses.length === 0 ? (
        <div className="empty-state">
          <h3>No opening courses match your filter</h3>
          <p>Reset your side or search filter to browse all available courses.</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setSideFilter('all');
              setSearchQuery('');
            }}
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="course-grid">
          {filteredCourses.map((course) => {
            const pct =
              course.totalLessons > 0
                ? Math.round((course.completedLessons / course.totalLessons) * 100)
                : 0;
            return (
              <article key={course.opening.id} className="course-row">
                <div className="course-row__top">
                  <div>
                    <h2 className="course-row__title">{course.opening.name}</h2>
                    <div className="course-row__meta">
                      <span className="mono">{course.opening.eco}</span>{' '}
                      {course.opening.side === 'white' ? 'White' : 'Black'}{' '}
                      ({course.totalLessons} lessons, up to {course.opening.maxDepthMoves} moves)
                    </div>
                  </div>
                  <span className={`tag ${pct === 100 ? 'tag--mastered' : pct > 0 ? 'tag--sharp' : ''}`}>
                    {pct === 100 ? 'Complete' : pct > 0 ? `${pct}%` : 'Start fresh'}
                  </span>
                </div>

                <p className="course-row__desc">{course.opening.description}</p>

                <div className="course-row__progress">
                  <div className="course-row__progress-labels tabular">
                    <span>
                      {course.completedLessons} of {course.totalLessons} lessons learned
                    </span>
                    <span>
                      {course.learnedPositions}/{course.trainablePositions} moves
                    </span>
                  </div>
                  <div className="progress-meter" style={{ width: '100%' }} aria-hidden="true">
                    <div
                      className="progress-meter__bar"
                      style={{ transform: `scaleX(${course.totalLessons > 0 ? course.completedLessons / course.totalLessons : 0})` }}
                    />
                  </div>
                </div>

                <div className="course-row__foot">
                  <span className="course-row__next">
                    {course.nextLessonTitle
                      ? `Next: L${course.nextLessonNumber} ${course.nextLessonTitle}`
                      : 'Add lines in Repertoire studio'}
                  </span>
                  <button
                    type="button"
                    className={`btn btn--sm ${course.completedLessons === 0 ? 'btn--primary' : 'btn--walnut'}`}
                    onClick={() => {
                      setSelectedOpeningId(course.opening.id);
                      setActiveLessonId('');
                      onSyncUrl(course.opening.id);
                    }}
                  >
                    <GraduationCap size={14} aria-hidden="true" />
                    <span>{course.completedLessons === 0 ? 'Start course' : 'Continue'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
