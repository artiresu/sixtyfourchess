export type ChessSide = 'white' | 'black';

export type CardState = 'new' | 'learning' | 'review' | 'relearning';

export type SrsRating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export type MasteryTier = 'New' | 'Learning' | 'Familiar' | 'Sharp' | 'Mastered';

export type MoveClassification =
  | 'book'
  | 'alternative'
  | 'best'
  | 'great'
  | 'playable'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  isDemo: boolean;
  createdAt: string;
}

export interface OpeningSummary {
  id: string;
  userId: string | null; // null = curated global starter catalog cloned or shared
  slug: string;
  name: string;
  eco: string;
  side: ChessSide;
  family: string;
  description: string;
  difficulty: 'Club' | 'Tournament' | 'Deep Theory';
  isCurated: boolean;
  totalNodes: number;
  trainableNodes: number;
  lineCount: number;
  maxDepthMoves: number;
  createdAt: string;
  updatedAt: string;
}

export interface MoveNode {
  id: string;
  openingId: string;
  parentId: string | null;
  ply: number; // 1 = White's 1st move, 2 = Black's 1st move, etc.
  san: string;
  uci: string; // e.g. e2e4, e7e8q
  fenBefore: string;
  fenAfter: string;
  variationName: string | null;
  comment: string;
  nag: string | null; // !, !!, !?, ?!, ?, ??
  isMainline: boolean;
  isTrap: boolean;
  sortOrder: number;
}

export interface CardProgress {
  nodeId: string;
  openingId: string;
  state: CardState;
  stabilityDays: number; // SRS interval / memory stability in days
  easeFactor: number; // default 2.5
  intervalDays: number;
  repetitions: number;
  lapses: number;
  correctCount: number;
  wrongCount: number;
  hintCount: number;
  streak: number;
  lastRating: SrsRating | null;
  lastReviewedAt: string | null;
  dueAt: string; // ISO string
  avgResponseMs: number | null;
}

export interface TrainingCardItem {
  node: MoveNode;
  openingId: string;
  openingName: string;
  openingSide: ChessSide;
  eco: string;
  pathFromRoot: MoveNode[]; // Full sequence from move 1 up to and including `node`
  siblingsAtParent: MoveNode[]; // Other valid repertoire replies at the same fenBefore (if any)
  progress: CardProgress | null;
  priorityReason: 'relearning' | 'due' | 'weak' | 'new';
  masteryScore: number;
}

export interface BranchMasteryNode {
  nodeId: string;
  san: string;
  ply: number;
  variationName: string | null;
  isTrainable: boolean;
  isTrap: boolean;
  isMainline: boolean;
  masteryScore: number;
  accuracy: number | null;
  state: CardState;
  dueCount: number;
  weakCount: number;
  totalTrainableInSubtree: number;
  studiedInSubtree: number;
  children: BranchMasteryNode[];
}

export interface TroubleSpot {
  nodeId: string;
  openingId: string;
  openingName: string;
  openingSide: ChessSide;
  variationName: string | null;
  san: string;
  ply: number;
  fenBefore: string;
  comment: string;
  lineSummary: string;
  accuracy: number;
  lapses: number;
  wrongCount: number;
  masteryScore: number;
  lastReviewedAt: string | null;
}

export interface OpeningLedgerEntry {
  opening: OpeningSummary;
  studiedCount: number;
  masteredCount: number;
  dueCount: number;
  newCount: number;
  weakCount: number;
  masteryPercent: number;
  tier: MasteryTier;
  accuracyPercent: number | null;
  retentionPercent: number | null;
  averageStabilityDays: number;
  lastPracticedAt: string | null;
  branchTree: BranchMasteryNode[];
  troubleSpots: TroubleSpot[];
}

export interface ForecastDay {
  date: string; // YYYY-MM-DD
  label: string; // Today, Tomorrow, Mon, Tue...
  dueCount: number;
}

export interface ActivityDay {
  date: string; // YYYY-MM-DD
  reviews: number;
}

export interface LedgerOverview {
  totalOpeningsStarted: number;
  totalPositionsStudied: number;
  totalDueNow: number;
  overallMasteryPercent: number;
  overallAccuracyPercent: number | null;
  currentStreakDays: number;
  reviewsLast7Days: number;
  forecast7Days: ForecastDay[];
  activity28Days: ActivityDay[];
  entries: OpeningLedgerEntry[];
  topTroubleSpots: TroubleSpot[];
}

export interface GameDeviationItem {
  openingId: string;
  openingName: string;
  side: ChessSide;
  nodeId: string;
  expectedSan: string;
  playedSan: string;
  ply: number;
  fenBefore: string;
  lineSummary: string;
  occurrences: number;
  sampleOpponent: string;
  sampleGameUrl: string | null;
}

export interface OpponentSidelineItem {
  openingId: string;
  openingName: string;
  side: ChessSide;
  parentNodeId: string | null;
  opponentMoveSan: string;
  opponentMoveUci: string;
  ply: number;
  fenAfterOpponent: string;
  lineSummary: string;
  occurrences: number;
  sampleOpponent: string;
  sampleGameUrl: string | null;
}

export interface GameSyncReport {
  platform: 'lichess' | 'chesscom';
  username: string;
  gamesScanned: number;
  matchedGames: number;
  playerDeviations: GameDeviationItem[];
  opponentSidelines: OpponentSidelineItem[];
}

export type ExternalTimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily' | 'classical' | 'other';

export interface ExternalGameSummary {
  id: string;
  platform: 'chesscom' | 'lichess' | 'pgn';
  url: string | null;
  playedAt: string;
  timeClass: ExternalTimeClass;
  timeControl: string;
  whiteName: string;
  whiteRating: number | null;
  blackName: string;
  blackRating: number | null;
  playerSide: ChessSide | null;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  playerOutcome: 'win' | 'loss' | 'draw' | null;
  termination: string;
  eco: string | null;
  openingName: string | null;
  moveCount: number;
  pgn: string;
  movesSan: string[];
  repertoireMatch: {
    openingId: string;
    openingName: string;
    bookPlies: number;
  } | null;
}

export interface RecentGamesResponse {
  platform: 'chesscom' | 'lichess';
  username: string;
  games: ExternalGameSummary[];
}

export interface OpeningExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  total: number;
  averageRating: number | null;
  openingName: string | null;
  inRepertoire: boolean;
}

export interface OpeningExplorerTopGame {
  id: string;
  whiteName: string;
  whiteRating: number | null;
  blackName: string;
  blackRating: number | null;
  winner: 'white' | 'black' | 'draw';
  year: number | null;
  url: string;
}

export interface OpeningExplorerResponse {
  fen: string;
  opening: { eco: string; name: string } | null;
  totalGames: number;
  white: number;
  draws: number;
  black: number;
  moves: OpeningExplorerMove[];
  topGames: OpeningExplorerTopGame[];
}

export interface SurpriseScenario {
  id: string;
  openingId: string | null;
  openingName: string;
  eco: string;
  side: ChessSide;
  title: string;
  category: 'Trap' | 'Off-Book Deviation' | 'Tactical Punishment' | 'Sharp Sideline';
  difficulty: 'Club' | 'Tournament' | 'Sharp';
  fen: string;
  lastOpponentMoveUci: string;
  lastOpponentMoveSan: string;
  leadInMovesSan: string[];
  prompt: string;
  expectedBestUci: string;
  expectedBestSan: string;
  acceptableMovesUci: string[];
  explanation: string;
  refutationNote: string;
  attemptsCount?: number;
  solvedCount?: number;
  lastOutcome?: MoveClassification | null;
}

export interface ReviewSubmission {
  nodeId: string;
  openingId: string;
  mistakes: number;
  usedHint: boolean;
  playedAlternative: boolean;
  responseMs: number;
  manualRating?: SrsRating;
  mode: 'learn' | 'review' | 'weak' | 'full-line';
}

export interface ReviewResult {
  progress: CardProgress;
  ratingUsed: SrsRating;
  nextDueLabel: string;
  masteryScore: number;
  previousMasteryScore: number;
  reviewLogId: string;
}
