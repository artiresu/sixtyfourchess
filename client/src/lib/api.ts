import type {
  CardProgress,
  ChessSide,
  GameSyncReport,
  LedgerOverview,
  MoveClassification,
  MoveNode,
  OpeningExplorerResponse,
  OpeningSummary,
  RecentGamesResponse,
  ReviewResult,
  ReviewSubmission,
  SrsRating,
  SurpriseScenario,
  TrainingCardItem,
  UserProfile,
} from '../../../shared/src/types.js';
import type { CourseOverviewItem } from '../../../shared/src/lessons.js';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  // Auth
  me: () => request<{ user: UserProfile | null }>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, password: string, displayName: string) =>
    request<{ user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    }),
  loginDemo: () => request<{ user: UserProfile }>('/api/auth/demo', { method: 'POST' }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Openings & Repertoire
  listOpenings: () => request<{ openings: OpeningSummary[] }>('/api/openings'),
  getOpeningTree: (openingId: string) =>
    request<{
      opening: OpeningSummary;
      nodes: MoveNode[];
      progress: Record<string, CardProgress>;
    }>(`/api/openings/${encodeURIComponent(openingId)}/tree`),
  createOpening: (payload: {
    name: string;
    eco?: string;
    side: ChessSide;
    family?: string;
    description?: string;
    difficulty?: 'Club' | 'Tournament' | 'Deep Theory';
  }) =>
    request<{ opening: OpeningSummary }>('/api/openings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importPgn: (payload: {
    name?: string;
    eco?: string;
    side: ChessSide;
    family?: string;
    description?: string;
    pgn: string;
  }) =>
    request<{ opening: OpeningSummary; nodes: MoveNode[]; importedCount: number }>(
      '/api/openings/import-pgn',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  exportPgn: (openingId: string) =>
    request<{ pgn: string; filename: string }>(
      `/api/openings/${encodeURIComponent(openingId)}/export-pgn`
    ),
  cloneOpening: (openingId: string) =>
    request<{ opening: OpeningSummary }>(
      `/api/openings/${encodeURIComponent(openingId)}/clone`,
      { method: 'POST' }
    ),
  addMoveNode: (
    openingId: string,
    payload: {
      parentId: string | null;
      sanOrUci: string;
      variationName?: string | null;
      comment?: string;
      nag?: string | null;
      isTrap?: boolean;
    }
  ) =>
    request<{ node: MoveNode; nodes: MoveNode[]; alreadyExisted?: boolean }>(
      `/api/openings/${encodeURIComponent(openingId)}/nodes`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  updateMoveNode: (
    openingId: string,
    nodeId: string,
    payload: {
      variationName?: string | null;
      comment?: string;
      nag?: string | null;
      isTrap?: boolean;
      isMainline?: boolean;
    }
  ) =>
    request<{ nodes: MoveNode[] }>(
      `/api/openings/${encodeURIComponent(openingId)}/nodes/${encodeURIComponent(nodeId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),
  deleteMoveNode: (openingId: string, nodeId: string) =>
    request<{ nodes: MoveNode[] }>(
      `/api/openings/${encodeURIComponent(openingId)}/nodes/${encodeURIComponent(nodeId)}`,
      { method: 'DELETE' }
    ),
  deleteOpening: (openingId: string) =>
    request<{ ok: boolean }>(`/api/openings/${encodeURIComponent(openingId)}`, {
      method: 'DELETE',
    }),
  resetOpeningProgress: (openingId: string) =>
    request<{ ok: boolean }>(
      `/api/openings/${encodeURIComponent(openingId)}/reset-progress`,
      { method: 'POST' }
    ),

  // Guided Learning Courses
  getCourses: () => request<{ courses: CourseOverviewItem[] }>('/api/training/courses'),
  completeLesson: (payload: {
    openingId: string;
    attempts: Array<{
      nodeId: string;
      mistakes: number;
      usedHint: boolean;
      playedAlternative: boolean;
      responseMs: number;
    }>;
  }) =>
    request<{
      ok: boolean;
      updatedCount: number;
      newlyLearnedCount: number;
      course: CourseOverviewItem;
    }>('/api/training/lesson-complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Training & SRS
  getTrainingQueue: (params: {
    mode: 'learn' | 'review' | 'weak' | 'full-line';
    openingId?: string;
    nodeId?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams({ mode: params.mode });
    if (params.openingId) qs.set('openingId', params.openingId);
    if (params.nodeId) qs.set('nodeId', params.nodeId);
    if (params.limit) qs.set('limit', String(params.limit));
    return request<{
      mode: string;
      fallbackToNew: boolean;
      totalAvailable: number;
      items: TrainingCardItem[];
    }>(`/api/training/queue?${qs.toString()}`);
  },
  submitReview: (payload: ReviewSubmission) =>
    request<ReviewResult>('/api/training/review', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  overrideReviewRating: (reviewLogId: string, rating: SrsRating) =>
    request<ReviewResult>(`/api/training/review/${encodeURIComponent(reviewLogId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ rating }),
    }),

  // Surprise Scenarios
  getScenarios: (params?: { openingId?: string; side?: ChessSide; category?: string }) => {
    const qs = new URLSearchParams();
    if (params?.openingId) qs.set('openingId', params.openingId);
    if (params?.side) qs.set('side', params.side);
    if (params?.category) qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ scenarios: SurpriseScenario[] }>(`/api/training/scenarios${suffix}`);
  },
  recordScenarioAttempt: (payload: {
    scenarioId: string;
    openingId: string | null;
    playedUci: string;
    playedSan: string;
    classification: MoveClassification;
    cpLoss: number | null;
    solved: boolean;
  }) =>
    request<{ ok: boolean; id: string }>('/api/training/scenarios/attempt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Opening Record / Mastery Ledger & Game Sync
  getLedger: () => request<LedgerOverview>('/api/ledger'),
  analyzeExternalGames: (payload: {
    platform: 'lichess' | 'chesscom';
    username: string;
    maxGames?: number;
  }) =>
    request<GameSyncReport>('/api/training/analyze-games', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  fetchRecentGames: (payload: {
    platform: 'chesscom' | 'lichess';
    username: string;
    maxGames?: number;
  }) =>
    request<RecentGamesResponse>('/api/training/recent-games', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getOpeningExplorer: (fen: string) =>
    request<OpeningExplorerResponse>(
      `/api/training/opening-explorer?fen=${encodeURIComponent(fen)}`
    ),
  flagWeakSpot: (openingId: string, nodeId: string) =>
    request<{ ok: boolean }>('/api/training/flag-weak', {
      method: 'POST',
      body: JSON.stringify({ openingId, nodeId }),
    }),
};
