import type { CardProgress, CardState, MasteryTier, SrsRating } from './types.js';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export function createDefaultProgress(nodeId: string, openingId: string, nowIso?: string): CardProgress {
  return {
    nodeId,
    openingId,
    state: 'new',
    stabilityDays: 0,
    easeFactor: 2.5,
    intervalDays: 0,
    repetitions: 0,
    lapses: 0,
    correctCount: 0,
    wrongCount: 0,
    hintCount: 0,
    streak: 0,
    lastRating: null,
    lastReviewedAt: null,
    dueAt: nowIso ?? new Date().toISOString(),
    avgResponseMs: null,
  };
}

export function inferAutomaticRating(params: {
  mistakes: number;
  usedHint: boolean;
  playedAlternative: boolean;
  responseMs: number;
  previousState: CardState;
}): SrsRating {
  if (params.mistakes > 0) return 1; // Again
  if (params.usedHint || params.playedAlternative) return 2; // Hard
  if (
    (params.previousState === 'review' || params.previousState === 'learning') &&
    params.responseMs > 0 &&
    params.responseMs <= 3800
  ) {
    return 4; // Easy (fast, confident recall)
  }
  return 3; // Good
}

/**
 * Position-level FSRS-inspired / enhanced SM-2 scheduler.
 * Smoothly schedules short learning steps (10m -> 1d -> 3d -> ...) and
 * respects lapses, ease adaptation, and fast recall.
 */
export function scheduleNextReview(
  existing: CardProgress | null,
  nodeId: string,
  openingId: string,
  input: {
    rating: SrsRating;
    mistakes: number;
    usedHint: boolean;
    responseMs: number;
    now?: Date;
  }
): { progress: CardProgress; nextDueLabel: string } {
  const now = input.now ?? new Date();
  const prev = existing ?? createDefaultProgress(nodeId, openingId, now.toISOString());

  let state: CardState = prev.state;
  let ease = prev.easeFactor;
  let reps = prev.repetitions;
  let lapses = prev.lapses;
  let intervalDays = prev.intervalDays;
  let stabilityDays = prev.stabilityDays;
  let streak = prev.streak;
  let delayMs = DAY_MS;
  let nextDueLabel = '1 day';

  const totalAttemptsBefore = prev.correctCount + prev.wrongCount;
  const clampedMs = Math.max(400, Math.min(input.responseMs || 4000, 60000));
  const avgResponseMs =
    prev.avgResponseMs === null
      ? clampedMs
      : Math.round((prev.avgResponseMs * Math.min(totalAttemptsBefore, 8) + clampedMs) / (Math.min(totalAttemptsBefore, 8) + 1));

  if (input.rating === 1) {
    // Again — mistake made; re-queue soon in session and record lapse if already learned
    if (prev.state === 'review') {
      lapses += 1;
      state = 'relearning';
    } else {
      state = 'learning';
    }
    reps = 0;
    streak = 0;
    ease = Math.max(1.35, Number((ease - 0.2).toFixed(2)));
    intervalDays = Math.max(0.007, prev.intervalDays > 4 ? Number((prev.intervalDays * 0.25).toFixed(2)) : 0.007);
    stabilityDays = Math.max(0.2, Number((prev.stabilityDays * 0.35).toFixed(2)));
    delayMs = 5 * MINUTE_MS;
    nextDueLabel = '5 min (this session)';
  } else if (input.rating === 2) {
    // Hard — needed hint or alternative nudge
    streak = prev.streak + 1;
    ease = Math.max(1.4, Number((ease - 0.12).toFixed(2)));
    if (prev.state === 'new' || prev.state === 'learning' || prev.state === 'relearning') {
      state = 'learning';
      reps = Math.max(1, reps);
      intervalDays = 0.5;
      stabilityDays = Math.max(0.5, prev.stabilityDays + 0.3);
      delayMs = 12 * 60 * MINUTE_MS;
      nextDueLabel = '12 hours';
    } else {
      state = 'review';
      reps += 1;
      intervalDays = Number(Math.max(1, prev.intervalDays * 1.2).toFixed(2));
      stabilityDays = Number(Math.max(intervalDays, prev.stabilityDays * 1.15).toFixed(2));
      delayMs = intervalDays * DAY_MS;
      nextDueLabel = formatIntervalDays(intervalDays);
    }
  } else if (input.rating === 3) {
    // Good — solid recall
    streak = prev.streak + 1;
    reps += 1;
    ease = Math.min(2.9, Number((ease + 0.02).toFixed(2)));
    if (prev.state === 'new') {
      state = 'learning';
      intervalDays = 1;
      stabilityDays = 1.2;
      delayMs = DAY_MS;
      nextDueLabel = '1 day';
    } else if (prev.state === 'learning' || prev.state === 'relearning') {
      state = 'review';
      intervalDays = prev.state === 'relearning' ? Math.max(1, Math.round(prev.intervalDays * 1.5)) : 3;
      stabilityDays = Math.max(intervalDays, prev.stabilityDays * 1.6);
      delayMs = intervalDays * DAY_MS;
      nextDueLabel = formatIntervalDays(intervalDays);
    } else {
      state = 'review';
      const base = Math.max(1, prev.intervalDays);
      intervalDays = Number(Math.min(180, Math.max(base + 1, base * ease)).toFixed(2));
      stabilityDays = Number(Math.min(240, Math.max(intervalDays, prev.stabilityDays * (ease * 0.92))).toFixed(2));
      delayMs = intervalDays * DAY_MS;
      nextDueLabel = formatIntervalDays(intervalDays);
    }
  } else {
    // 4 = Easy — instant confident recall
    streak = prev.streak + 1;
    reps += 1;
    ease = Math.min(3.1, Number((ease + 0.12).toFixed(2)));
    if (prev.state === 'new') {
      state = 'review';
      intervalDays = 3;
      stabilityDays = 3.5;
      delayMs = 3 * DAY_MS;
      nextDueLabel = '3 days';
    } else if (prev.state === 'learning' || prev.state === 'relearning') {
      state = 'review';
      intervalDays = 5;
      stabilityDays = 5.5;
      delayMs = 5 * DAY_MS;
      nextDueLabel = '5 days';
    } else {
      state = 'review';
      const base = Math.max(2, prev.intervalDays);
      intervalDays = Number(Math.min(240, base * ease * 1.28).toFixed(2));
      stabilityDays = Number(Math.min(300, Math.max(intervalDays, prev.stabilityDays * ease * 1.15)).toFixed(2));
      delayMs = intervalDays * DAY_MS;
      nextDueLabel = formatIntervalDays(intervalDays);
    }
  }

  const dueAt = new Date(now.getTime() + delayMs).toISOString();

  const progress: CardProgress = {
    nodeId,
    openingId,
    state,
    stabilityDays,
    easeFactor: ease,
    intervalDays,
    repetitions: reps,
    lapses,
    correctCount: prev.correctCount + (input.rating >= 2 ? 1 : 0),
    wrongCount: prev.wrongCount + (input.mistakes > 0 || input.rating === 1 ? Math.max(1, input.mistakes) : 0),
    hintCount: prev.hintCount + (input.usedHint ? 1 : 0),
    streak,
    lastRating: input.rating,
    lastReviewedAt: now.toISOString(),
    dueAt,
    avgResponseMs,
  };

  return { progress, nextDueLabel };
}

export function formatIntervalDays(days: number): string {
  if (days < 1 / 24) {
    const mins = Math.max(1, Math.round(days * 24 * 60));
    return `${mins} min`;
  }
  if (days < 1) {
    const hrs = Math.max(1, Math.round(days * 24));
    return `${hrs} hr${hrs === 1 ? '' : 's'}`;
  }
  if (days < 30) {
    const rounded = Math.round(days);
    return `${rounded} day${rounded === 1 ? '' : 's'}`;
  }
  const months = (days / 30).toFixed(1).replace(/\.0$/, '');
  return `${months} mo`;
}

/**
 * Computes a 0-100 mastery score for a single trainable opening position.
 * Weights: stability (55%), accuracy (30%), streak/state (15%), minus recency decay if overdue.
 */
export function computeCardMastery(progress: CardProgress | null, now: Date = new Date()): number {
  if (!progress || (progress.state === 'new' && progress.correctCount === 0 && progress.wrongCount === 0)) {
    return 0;
  }

  // Logarithmic stability score: ~1d -> 18, 3d -> 30, 7d -> 40, 14d -> 48, 30d+ -> 55
  const stabilityScore = Math.min(55, Math.log2(1 + Math.max(0, progress.stabilityDays)) * 11.2);

  const total = progress.correctCount + progress.wrongCount;
  const accuracy = total > 0 ? progress.correctCount / total : 0;
  const accuracyScore = accuracy * 30;

  let stateScore = 0;
  if (progress.state === 'review') stateScore = 10 + Math.min(5, progress.streak * 1.2);
  else if (progress.state === 'learning') stateScore = 5 + Math.min(4, progress.streak);
  else if (progress.state === 'relearning') stateScore = 3;

  // Mild overdue decay (up to -18 points when severely overdue)
  let overduePenalty = 0;
  if (progress.dueAt && progress.state === 'review') {
    const overdueDays = (now.getTime() - new Date(progress.dueAt).getTime()) / DAY_MS;
    if (overdueDays > 0 && progress.stabilityDays > 0) {
      overduePenalty = Math.min(18, (overdueDays / Math.max(2, progress.stabilityDays)) * 10);
    }
  }

  const raw = stabilityScore + accuracyScore + stateScore - overduePenalty;
  return Math.max(5, Math.min(100, Math.round(raw)));
}

export function getMasteryTier(masteryPercent: number, studiedCount: number): MasteryTier {
  if (studiedCount === 0 || masteryPercent === 0) return 'New';
  if (masteryPercent < 35) return 'Learning';
  if (masteryPercent < 65) return 'Familiar';
  if (masteryPercent < 85) return 'Sharp';
  return 'Mastered';
}

export function isCardDue(progress: CardProgress | null, now: Date = new Date()): boolean {
  if (!progress || progress.state === 'new') return false;
  return new Date(progress.dueAt).getTime() <= now.getTime();
}

export function isWeakSpot(progress: CardProgress | null): boolean {
  if (!progress) return false;
  const total = progress.correctCount + progress.wrongCount;
  if (total === 0) return false;
  const accuracy = (progress.correctCount / total) * 100;
  return progress.lapses >= 1 || accuracy < 75 || progress.lastRating === 1 || progress.easeFactor < 2.0;
}

export function computeRetrievability(progress: CardProgress | null, now: Date = new Date()): number | null {
  if (!progress || !progress.lastReviewedAt || progress.stabilityDays <= 0) return null;
  const elapsedDays = Math.max(0, (now.getTime() - new Date(progress.lastReviewedAt).getTime()) / DAY_MS);
  // Standard forgetting curve approximation R(t) = exp(-t / (S * 1.44))
  const r = Math.exp(-elapsedDays / Math.max(0.5, progress.stabilityDays * 1.44));
  return Math.round(Math.max(0, Math.min(1, r)) * 100);
}
