import { Router } from 'express';
import { requireAuth, type AuthenticatedRequest } from '../auth/auth.js';
import { getDb } from '../db/connection.js';
import {
  getAccessibleOpenings,
  getMoveNodesForOpening,
  getUserProgressMap,
} from '../db/repository.js';
import {
  computeCardMastery,
  computeRetrievability,
  getMasteryTier,
  isCardDue,
  isWeakSpot,
} from '../../../shared/src/srs.js';
import {
  buildBranchMasteryTree,
  extractTroubleSpots,
  isPlayerMovePly,
} from '../../../shared/src/tree.js';
import type {
  ActivityDay,
  ForecastDay,
  LedgerOverview,
  OpeningLedgerEntry,
  TroubleSpot,
} from '../../../shared/src/types.js';

export const ledgerRouter = Router();
ledgerRouter.use(requireAuth);

function computeStudyStreakDays(userId: string): { streakDays: number; reviewsLast7Days: number } {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT DISTINCT substr(reviewed_at, 1, 10) as day
       FROM review_logs
       WHERE user_id = ?
       ORDER BY day DESC
       LIMIT 60`
    )
    .all(userId) as Array<{ day: string }>;

  const weekAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const recentRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM review_logs WHERE user_id = ? AND reviewed_at >= ?`)
    .get(userId, weekAgoIso) as { cnt: number };

  if (rows.length === 0) {
    return { streakDays: 0, reviewsLast7Days: recentRow.cnt };
  }

  const daySet = new Set(rows.map((r) => r.day));
  const today = new Date();
  let streak = 0;

  // Check if studied today or yesterday to keep active streak alive
  for (let offset = 0; offset < 60; offset++) {
    const d = new Date(today.getTime() - offset * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    if (daySet.has(key)) {
      streak += 1;
    } else if (offset === 0) {
      // Allowed to not have reviewed yet today if yesterday was studied
      continue;
    } else {
      break;
    }
  }

  return { streakDays: streak, reviewsLast7Days: recentRow.cnt };
}

function buildActivity28Days(userId: string, now: Date): ActivityDay[] {
  const db = getDb();
  const startDay = new Date(now.getTime() - 27 * 24 * 60 * 60 * 1000);
  const startIso = startDay.toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT substr(reviewed_at, 1, 10) as day, COUNT(*) as cnt
       FROM review_logs
       WHERE user_id = ? AND substr(reviewed_at, 1, 10) >= ?
       GROUP BY day`
    )
    .all(userId, startIso) as Array<{ day: string; cnt: number }>;

  const byDay = new Map(rows.map((r) => [r.day, r.cnt]));
  const result: ActivityDay[] = [];
  for (let offset = 27; offset >= 0; offset--) {
    const d = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    result.push({ date: key, reviews: byDay.get(key) ?? 0 });
  }
  return result;
}

function buildForecast7Days(
  allProgress: Map<string, import('../../../shared/src/types.js').CardProgress>,
  now: Date
): ForecastDay[] {
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const counts = [0, 0, 0, 0, 0, 0, 0];

  for (const prog of allProgress.values()) {
    if (prog.state === 'new') continue;
    const dueMs = new Date(prog.dueAt).getTime();
    if (dueMs <= now.getTime()) {
      counts[0] += 1;
    } else {
      const dayBucket = Math.floor((dueMs - startOfToday) / DAY_MS);
      if (dayBucket >= 0 && dayBucket < 7) {
        counts[dayBucket] += 1;
      }
    }
  }

  return counts.map((dueCount, i) => {
    const d = new Date(startOfToday + i * DAY_MS);
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : dayNames[d.getDay()];
    return {
      date: d.toISOString().slice(0, 10),
      label,
      dueCount,
    };
  });
}

ledgerRouter.get('/', (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const now = new Date();
  const openings = getAccessibleOpenings(userId);
  const allProgress = getUserProgressMap(userId);

  const entries: OpeningLedgerEntry[] = [];
  const allTroubleSpots: TroubleSpot[] = [];

  let totalOpeningsStarted = 0;
  let totalPositionsStudied = 0;
  let totalDueNow = 0;
  let totalCorrect = 0;
  let totalWrong = 0;
  let masteryWeightedSum = 0;
  let masteryWeightedDenom = 0;

  for (const opening of openings) {
    const nodes = getMoveNodesForOpening(opening.id);
    const trainableNodes = nodes.filter((n) => isPlayerMovePly(n.ply, opening.side));

    let studiedCount = 0;
    let masteredCount = 0;
    let dueCount = 0;
    let newCount = 0;
    let weakCount = 0;
    let openingMasterySum = 0;
    let openingCorrect = 0;
    let openingWrong = 0;
    let stabilitySum = 0;
    let retentionSum = 0;
    let retentionCount = 0;
    let lastPracticedAt: string | null = null;

    for (const node of trainableNodes) {
      const prog = allProgress.get(node.id) ?? null;
      const attempts = prog ? prog.correctCount + prog.wrongCount : 0;
      const cardMastery = computeCardMastery(prog, now);
      openingMasterySum += cardMastery;

      if (!prog || attempts === 0) {
        newCount += 1;
      } else {
        studiedCount += 1;
        if (cardMastery >= 80) masteredCount += 1;
        if (isCardDue(prog, now)) dueCount += 1;
        if (isWeakSpot(prog)) weakCount += 1;
        openingCorrect += prog.correctCount;
        openingWrong += prog.wrongCount;
        stabilitySum += prog.stabilityDays;
        const ret = computeRetrievability(prog, now);
        if (ret !== null) {
          retentionSum += ret;
          retentionCount += 1;
        }
        if (prog.lastReviewedAt && (!lastPracticedAt || prog.lastReviewedAt > lastPracticedAt)) {
          lastPracticedAt = prog.lastReviewedAt;
        }
      }
    }

    const masteryPercent =
      trainableNodes.length > 0 ? Math.round(openingMasterySum / trainableNodes.length) : 0;
    const tier = getMasteryTier(masteryPercent, studiedCount);
    const openingAttempts = openingCorrect + openingWrong;
    const accuracyPercent = openingAttempts > 0 ? Math.round((openingCorrect / openingAttempts) * 100) : null;
    const retentionPercent = retentionCount > 0 ? Math.round(retentionSum / retentionCount) : null;
    const averageStabilityDays =
      studiedCount > 0 ? Number((stabilitySum / studiedCount).toFixed(1)) : 0;

    const branchTree = buildBranchMasteryTree(nodes, opening.side, allProgress, now);
    const troubleSpots = extractTroubleSpots(
      opening.id,
      opening.name,
      opening.side,
      nodes,
      allProgress,
      now
    );

    if (studiedCount > 0) {
      totalOpeningsStarted += 1;
      masteryWeightedSum += masteryPercent * trainableNodes.length;
      masteryWeightedDenom += trainableNodes.length;
    }
    totalPositionsStudied += studiedCount;
    totalDueNow += dueCount;
    totalCorrect += openingCorrect;
    totalWrong += openingWrong;

    allTroubleSpots.push(...troubleSpots);

    entries.push({
      opening,
      studiedCount,
      masteredCount,
      dueCount,
      newCount,
      weakCount,
      masteryPercent,
      tier,
      accuracyPercent,
      retentionPercent,
      averageStabilityDays,
      lastPracticedAt,
      branchTree,
      troubleSpots,
    });
  }

  // Sort entries: started openings first by dueCount desc then mastery desc, then unstarted
  entries.sort((a, b) => {
    const aStarted = a.studiedCount > 0 ? 1 : 0;
    const bStarted = b.studiedCount > 0 ? 1 : 0;
    if (aStarted !== bStarted) return bStarted - aStarted;
    if (a.dueCount !== b.dueCount) return b.dueCount - a.dueCount;
    if (a.masteryPercent !== b.masteryPercent) return b.masteryPercent - a.masteryPercent;
    return a.opening.name.localeCompare(b.opening.name);
  });

  allTroubleSpots.sort((a, b) => a.masteryScore - b.masteryScore || b.wrongCount - a.wrongCount);

  const { streakDays, reviewsLast7Days } = computeStudyStreakDays(userId);
  const forecast7Days = buildForecast7Days(allProgress, now);
  const activity28Days = buildActivity28Days(userId, now);
  const overallAttempts = totalCorrect + totalWrong;

  const overview: LedgerOverview = {
    totalOpeningsStarted,
    totalPositionsStudied,
    totalDueNow,
    overallMasteryPercent:
      masteryWeightedDenom > 0 ? Math.round(masteryWeightedSum / masteryWeightedDenom) : 0,
    overallAccuracyPercent:
      overallAttempts > 0 ? Math.round((totalCorrect / overallAttempts) * 100) : null,
    currentStreakDays: streakDays,
    reviewsLast7Days,
    forecast7Days,
    activity28Days,
    entries,
    topTroubleSpots: allTroubleSpots.slice(0, 12),
  };

  res.json(overview);
});
