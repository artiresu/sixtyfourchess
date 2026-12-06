import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Play,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { LearnView } from './LearnView';
import { RepertoireView } from './RepertoireView';
import { api } from '../lib/api';
import {
  extractOpeningLessons,
  type CourseOverviewItem,
  type OpeningLesson,
} from '../../../shared/src/lessons.js';
import type {
  BranchMasteryNode,
  CardProgress,
  ChessSide,
  LedgerOverview,
  MasteryTier,
  MoveNode,
  OpeningSummary,
} from '../../../shared/src/types.js';
import type { TrainMode } from './TrainerView';

export type OpeningSubTab = 'lessons' | 'mastery' | 'edit';

interface OpeningsHubViewProps {
  openings: OpeningSummary[];
  ledger: LedgerOverview | null;
  loading: boolean;
  error: string | null;
  selectedOpeningId: string;
  activeSubTab: OpeningSubTab;
  activeLessonId: string;
  onSyncUrl: (openingId: string, subTab?: OpeningSubTab, lessonId?: string) => void;
  onStartPractice: (openingId: string, mode: TrainMode, nodeId?: string) => void;
  onOpenProgress: () => void;
  onRefreshAll: () => Promise<void>;
}

interface SummarizedBranch {
  nodeId: string;
  label: string;
  firstMove: string;
  depth: number;
  isTrap: boolean;
  masteryScore: number;
  studied: number;
  total: number;
  dueCount: number;
  weakCount: number;
}

function tierBadgeClass(tier: MasteryTier): string {
  switch (tier) {
    case 'Mastered':
      return 'tag tag--mastered';
    case 'Sharp':
      return 'tag tag--sharp';
    case 'Familiar':
      return 'tag tag--familiar';
    case 'Learning':
      return 'tag tag--learning';
    default:
      return 'tag tag--new';
  }
}

function flattenBranches(roots: BranchMasteryNode[]): SummarizedBranch[] {
  const result: SummarizedBranch[] = [];
  const seen = new Set<string>();

  function walk(node: BranchMasteryNode, depth: number, isSplit: boolean): void {
    const hasName = Boolean(node.variationName);
    if ((hasName || isSplit) && !seen.has(node.nodeId)) {
      seen.add(node.nodeId);
      const moveNum = Math.ceil(node.ply / 2);
      const tag = node.ply % 2 === 1 ? `${moveNum}.${node.san}` : `${moveNum}...${node.san}`;
      result.push({
        nodeId: node.nodeId,
        label: node.variationName || `Branch ${tag}`,
        firstMove: tag,
        depth,
        isTrap: node.isTrap,
        masteryScore: node.masteryScore,
        studied: node.studiedInSubtree,
        total: node.totalTrainableInSubtree,
        dueCount: node.dueCount,
        weakCount: node.weakCount,
      });
    }
    const splitChildren = node.children.length > 1;
    for (const c of node.children) {
      walk(c, hasName || isSplit ? Math.min(depth + 1, 3) : depth, splitChildren);
    }
  }

  for (const r of roots) walk(r, 0, true);
  return result.slice(0, 14);
}

export const OpeningsHubView: React.FC<OpeningsHubViewProps> = ({
  openings,
  ledger,
  loading,
  error,
  selectedOpeningId,
  activeSubTab,
  activeLessonId,
  onSyncUrl,
  onStartPractice,
  onOpenProgress,
  onRefreshAll,
}) => {
  const [sideFilter, setSideFilter] = useState<'all' | ChessSide>('all');
  const [addMode, setAddMode] = useState<'none' | 'create' | 'import'>('none');
  const [courses, setCourses] = useState<CourseOverviewItem[]>([]);

  // Detail workspace state
  const [detailNodes, setDetailNodes] = useState<MoveNode[]>([]);
  const [detailProgress, setDetailProgress] = useState<Map<string, CardProgress>>(new Map());
  const [detailLoading, setDetailLoading] = useState<boolean>(false);

  const loadCourses = useCallback(async () => {
    try {
      const res = await api.getCourses();
      setCourses(res.courses);
    } catch {
      // ignore — fallback to openings list
    }
  }, []);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses, openings.length]);

  const loadOpeningDetail = useCallback(async (openingId: string) => {
    if (!openingId) {
      setDetailNodes([]);
      setDetailProgress(new Map());
      return;
    }
    setDetailLoading(true);
    try {
      const res = await api.getOpeningTree(openingId);
      setDetailNodes(res.nodes);
      setDetailProgress(new Map(Object.entries(res.progress)));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedOpeningId && !activeLessonId) {
      void loadOpeningDetail(selectedOpeningId);
    }
  }, [selectedOpeningId, activeLessonId, loadOpeningDetail]);

  const ledgerByOpeningId = useMemo(() => {
    const map = new Map<string, NonNullable<LedgerOverview['entries']>[number]>();
    for (const e of ledger?.entries ?? []) {
      map.set(e.opening.id, e);
    }
    return map;
  }, [ledger]);

  const courseByOpeningId = useMemo(() => {
    const map = new Map<string, CourseOverviewItem>();
    for (const c of courses) {
      map.set(c.opening.id, c);
    }
    return map;
  }, [courses]);

  const selectedOpening = useMemo(
    () => openings.find((o) => o.id === selectedOpeningId) ?? null,
    [openings, selectedOpeningId]
  );

  const detailLessons = useMemo<OpeningLesson[]>(() => {
    if (!selectedOpening) return [];
    return extractOpeningLessons(selectedOpening, detailNodes, detailProgress);
  }, [selectedOpening, detailNodes, detailProgress]);

  const recommendedLesson = useMemo(
    () => detailLessons.find((l) => l.status !== 'completed') ?? detailLessons[0] ?? null,
    [detailLessons]
  );

  // === VIEW 3: ACTIVE INTERACTIVE GUIDED LESSON ===
  if (selectedOpeningId && activeLessonId) {
    return (
      <LearnView
        initialOpeningId={selectedOpeningId}
        initialLessonId={activeLessonId}
        onSyncUrl={(opId, lesId) => {
          if (!opId) {
            onSyncUrl('');
          } else if (!lesId) {
            onSyncUrl(opId, 'lessons');
          } else {
            onSyncUrl(opId, 'lessons', lesId);
          }
        }}
        onProgressUpdated={() => {
          void onRefreshAll();
          void loadCourses();
        }}
        onOpenLedger={onOpenProgress}
      />
    );
  }

  // === ADD / IMPORT PGN INLINE VIEW ===
  if (addMode !== 'none') {
    return (
      <RepertoireView
        openings={openings}
        standalonePanel={addMode}
        onCloseStandalone={(createdOpeningId) => {
          setAddMode('none');
          if (createdOpeningId) {
            onSyncUrl(createdOpeningId, 'edit');
          }
        }}
        onRefreshAll={async () => {
          await onRefreshAll();
          await loadCourses();
        }}
        onStartTraining={(opId, mode) =>
          mode === 'learn' ? onSyncUrl(opId, 'lessons') : onStartPractice(opId, mode)
        }
      />
    );
  }

  // === VIEW 2: SINGLE OPENING WORKSPACE (Lessons · Mastery · Edit & PGN) ===
  if (selectedOpeningId && selectedOpening) {
    const entry = ledgerByOpeningId.get(selectedOpening.id) ?? null;
    const branches = entry ? flattenBranches(entry.branchTree) : [];
    const completedLessons = detailLessons.filter((l) => l.status === 'completed').length;

    return (
      <div className="container">
        <div className="page-header">
          <div>
            <button
              type="button"
              className="btn btn--sm"
              style={{ marginBottom: 8 }}
              onClick={() => onSyncUrl('')}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>All openings</span>
            </button>
            <div className="meta-row">
              <h1 className="page-header__title">{selectedOpening.name}</h1>
              <span className="tag mono">{selectedOpening.eco}</span>
              <span className="tag">{selectedOpening.side === 'white' ? 'White' : 'Black'}</span>
              {entry && <span className={tierBadgeClass(entry.tier)}>{entry.tier}</span>}
            </div>
            <p className="page-header__sub">{selectedOpening.description}</p>
          </div>

          <div className="toolbar-row">
            {entry && entry.dueCount > 0 ? (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => onStartPractice(selectedOpening.id, 'review')}
              >
                <Play size={15} aria-hidden="true" />
                <span>Review {entry.dueCount} due</span>
              </button>
            ) : recommendedLesson ? (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => onSyncUrl(selectedOpening.id, 'lessons', recommendedLesson.id)}
              >
                <Play size={15} aria-hidden="true" />
                <span>Start Lesson {recommendedLesson.lessonNumber}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Clean 3-tab Sub-Navigation inside the Opening */}
        <div className="toolbar-row" style={{ marginBottom: 20, justifyContent: 'space-between' }}>
          <div className="segmented" role="tablist" aria-label="Opening workspace tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'lessons'}
              className={`segmented__btn ${activeSubTab === 'lessons' ? 'segmented__btn--active' : ''}`}
              onClick={() => onSyncUrl(selectedOpening.id, 'lessons')}
            >
              Lessons ({completedLessons}/{detailLessons.length || selectedOpening.lineCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'mastery'}
              className={`segmented__btn ${activeSubTab === 'mastery' ? 'segmented__btn--active' : ''}`}
              onClick={() => onSyncUrl(selectedOpening.id, 'mastery')}
            >
              Mastery ({entry?.masteryPercent ?? 0}%)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'edit'}
              className={`segmented__btn ${activeSubTab === 'edit' ? 'segmented__btn--active' : ''}`}
              onClick={() => onSyncUrl(selectedOpening.id, 'edit')}
            >
              Edit &amp; PGN
            </button>
          </div>

          {entry && entry.weakCount > 0 && activeSubTab !== 'edit' && (
            <button
              type="button"
              className="btn btn--sm btn--walnut"
              onClick={() => onStartPractice(selectedOpening.id, 'weak')}
            >
              Drill {entry.weakCount} weak spots
            </button>
          )}
        </div>

        {/* SUB-TAB 1: LESSONS */}
        {activeSubTab === 'lessons' && (
          detailLoading ? (
            <div className="skeleton" style={{ height: 280 }} />
          ) : detailLessons.length === 0 ? (
            <div className="empty-state">
              <h3>No lines in this opening yet</h3>
              <p>Switch to Edit &amp; PGN to add moves directly on the board.</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => onSyncUrl(selectedOpening.id, 'edit')}
              >
                Open board editor
              </button>
            </div>
          ) : (
            <>
              {recommendedLesson && (
                <section className="recommended-banner" aria-label="Recommended next lesson">
                  <div>
                    <h2 style={{ fontSize: 'var(--text-lg)' }}>
                      Lesson {recommendedLesson.lessonNumber}: {recommendedLesson.title}
                    </h2>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-2)', marginTop: 4 }}>
                      {recommendedLesson.goalSummary}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => onSyncUrl(selectedOpening.id, 'lessons', recommendedLesson.id)}
                  >
                    <Play size={15} aria-hidden="true" />
                    <span>
                      {recommendedLesson.status === 'completed'
                        ? 'Replay lesson'
                        : `Start Lesson ${recommendedLesson.lessonNumber}`}
                    </span>
                  </button>
                </section>
              )}

              <div className="lesson-list" aria-label="Opening variation lessons">
                {detailLessons.map((lesson) => {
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
                          {lesson.totalMoves} moves, {lesson.learnedCount}/{lesson.trainableNodeIds.length} moves learned
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`btn btn--sm ${isNext ? 'btn--primary' : ''}`}
                        onClick={() => onSyncUrl(selectedOpening.id, 'lessons', lesson.id)}
                      >
                        <Play size={14} aria-hidden="true" />
                        <span>{lesson.status === 'completed' ? 'Replay' : 'Start'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )
        )}

        {/* SUB-TAB 2: MASTERY TREE & WEAK SPOTS */}
        {activeSubTab === 'mastery' && (
          <div className="study-panel">
            <div className="branch-drawer">
              <div>
                <h2 style={{ fontSize: 'var(--text-md)', marginBottom: 12 }}>Branch mastery</h2>
                {branches.length === 0 ? (
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                    Complete your first lesson to see per-branch mastery scores.
                  </p>
                ) : (
                  <div className="branch-tree">
                    {branches.map((br) => (
                      <div key={br.nodeId} className="branch-item" style={{ marginLeft: br.depth * 12 }}>
                        <div className="branch-item__left">
                          <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-accent)' }}>
                            {br.firstMove}
                          </span>
                          <span className="branch-item__name">{br.label}</span>
                          {br.isTrap && <span className="tag tag--error">Trap</span>}
                        </div>
                        <div className="branch-item__right">
                          <span>
                            {br.masteryScore}% ({br.studied}/{br.total})
                          </span>
                          {br.weakCount > 0 && <span className="tag tag--error">{br.weakCount} weak</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h2 style={{ fontSize: 'var(--text-md)', marginBottom: 12 }}>
                  Trouble spots ({entry?.troubleSpots.length ?? 0})
                </h2>
                {!entry || entry.troubleSpots.length === 0 ? (
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                    No trouble positions flagged in this opening yet.
                  </p>
                ) : (
                  <div className="branch-tree">
                    {entry.troubleSpots.slice(0, 8).map((spot) => (
                      <div key={spot.nodeId} className="branch-item">
                        <div style={{ minWidth: 0 }}>
                          <div className="branch-item__name">
                            Move {Math.ceil(spot.ply / 2)}: <span className="mono">{spot.san}</span>
                          </div>
                          <div className="trouble-row__line mono">{spot.lineSummary}</div>
                        </div>
                        <button
                          type="button"
                          className="btn btn--sm btn--walnut"
                          onClick={() => onStartPractice(selectedOpening.id, 'weak', spot.nodeId)}
                        >
                          Drill
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* SUB-TAB 3: EDIT & PGN */}
        {activeSubTab === 'edit' && (
          <RepertoireView
            openings={openings}
            embeddedOpeningId={selectedOpening.id}
            onEmbeddedDeleted={() => onSyncUrl('')}
            onEmbeddedCloned={(newId) => onSyncUrl(newId, 'edit')}
            onRefreshAll={async () => {
              await onRefreshAll();
              await loadCourses();
              await loadOpeningDetail(selectedOpening.id);
            }}
            onStartTraining={(opId, mode) =>
              mode === 'learn' ? onSyncUrl(opId, 'lessons') : onStartPractice(opId, mode)
            }
          />
        )}
      </div>
    );
  }

  // === VIEW 1: OPENINGS HOME (Calm, Single Unified List) ===
  const filteredOpenings = openings.filter((op) => sideFilter === 'all' || op.side === sideFilter);
  const totalDue = ledger?.totalDueNow ?? 0;

  return (
    <div className="container">
      {totalDue > 0 && (
        <section className="recommended-banner" aria-label="Daily review reminder">
          <div>
            <h2 style={{ fontSize: 'var(--text-lg)' }}>
              {totalDue} {totalDue === 1 ? 'review' : 'reviews'} ready today
            </h2>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-2)', marginTop: 4 }}>
              Keep your memorized lines sharp with spaced repetition before starting a new variation.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onStartPractice('', 'review')}
          >
            <Play size={15} aria-hidden="true" />
            <span>Start daily review</span>
          </button>
        </section>
      )}

      <div className="page-header">
        <div>
          <h1 className="page-header__title">Your openings</h1>
          <p className="page-header__sub">
            Select any opening to learn it step by step, inspect branch mastery, or customize lines.
          </p>
        </div>

        <div className="toolbar-row">
          <div className="segmented" role="group" aria-label="Filter by side">
            {(
              [
                ['all', 'All'],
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

          <button type="button" className="btn btn--sm" onClick={() => setAddMode('create')}>
            <Plus size={14} aria-hidden="true" />
            <span>New</span>
          </button>
          <button type="button" className="btn btn--sm" onClick={() => setAddMode('import')}>
            <Upload size={14} aria-hidden="true" />
            <span>Import PGN</span>
          </button>
        </div>
      </div>

      {loading && openings.length === 0 ? (
        <div className="skeleton" style={{ height: 320 }} />
      ) : error && openings.length === 0 ? (
        <div className="empty-state" role="alert">
          <h3>Could not load openings</h3>
          <p>{error}</p>
          <button type="button" className="btn btn--primary" onClick={() => void onRefreshAll()}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : (
        <div className="opening-hub-list" aria-label="Openings list">
          {filteredOpenings.map((op) => {
            const entry = ledgerByOpeningId.get(op.id);
            const course = courseByOpeningId.get(op.id);
            const masteryPct = entry?.masteryPercent ?? 0;
            const tier: MasteryTier = entry?.tier ?? 'New';
            const dueCount = entry?.dueCount ?? 0;
            const completedLessons = course?.completedLessons ?? 0;
            const totalLessons = course?.totalLessons ?? op.lineCount;

            return (
              <button
                key={op.id}
                type="button"
                className="opening-hub-row"
                onClick={() => onSyncUrl(op.id, 'lessons')}
              >
                <div className="opening-hub-row__main">
                  <div className="opening-hub-row__title-line">
                    <span className="opening-hub-row__title">{op.name}</span>
                    <span className="tag mono">{op.eco}</span>
                    <span className="tag">{op.side === 'white' ? 'White' : 'Black'}</span>
                    <span className={tierBadgeClass(tier)}>{tier}</span>
                  </div>
                  <div className="opening-hub-row__sub tabular">
                    {completedLessons} of {totalLessons} lessons learned, up to {op.maxDepthMoves} moves deep
                  </div>
                </div>

                <div className="opening-hub-row__stats">
                  {dueCount > 0 && <span className="tag tag--learning tabular">{dueCount} due</span>}
                  <div className="meter-stack">
                    <span className="tabular" style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
                      {masteryPct}% mastery
                    </span>
                    <div className="progress-meter" aria-hidden="true">
                      <div
                        className="progress-meter__bar"
                        style={{ transform: `scaleX(${masteryPct / 100})` }}
                      />
                    </div>
                  </div>
                  <ChevronRight size={18} style={{ color: 'var(--color-ink-muted)', flexShrink: 0 }} aria-hidden="true" />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
