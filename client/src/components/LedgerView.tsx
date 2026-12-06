import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Play,
  RefreshCw,
  Target,
} from 'lucide-react';
import { GameSyncPanel } from './GameSyncPanel';
import { SparringPane, type SparringConfig } from './SparringPane';
import type {
  BranchMasteryNode,
  LedgerOverview,
  MasteryTier,
  OpeningLedgerEntry,
} from '../../../shared/src/types.js';
import type { TrainMode } from './TrainerView';

interface LedgerViewProps {
  ledger: LedgerOverview | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onStartTraining: (openingId: string, mode: TrainMode, nodeId?: string) => void;
}

interface SummarizedBranch {
  nodeId: string;
  label: string;
  firstMove: string;
  ply: number;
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

function formatRelativeDate(iso: string | null): string {
  if (!iso) return 'Not started';
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/**
 * Extracts meaningful named variation branches & key branch-points from the full move tree
 * so the Opening Record displays a scannable, actionable mastery breakdown per line.
 */
function flattenVariationBranches(roots: BranchMasteryNode[]): SummarizedBranch[] {
  const result: SummarizedBranch[] = [];
  const seenIds = new Set<string>();

  function walk(node: BranchMasteryNode, depth: number, isBranchSplit: boolean): void {
    const hasNamedVar = Boolean(node.variationName);
    if ((hasNamedVar || isBranchSplit) && !seenIds.has(node.nodeId)) {
      seenIds.add(node.nodeId);
      const moveNum = Math.ceil(node.ply / 2);
      const moveTag = node.ply % 2 === 1 ? `${moveNum}.${node.san}` : `${moveNum}...${node.san}`;
      result.push({
        nodeId: node.nodeId,
        label: node.variationName || `Branch ${moveTag}`,
        firstMove: moveTag,
        ply: node.ply,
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
    for (const child of node.children) {
      walk(
        child,
        hasNamedVar || isBranchSplit ? Math.min(depth + 1, 3) : depth,
        splitChildren
      );
    }
  }

  for (const r of roots) {
    walk(r, 0, true);
  }

  return result.slice(0, 14);
}

export const LedgerView: React.FC<LedgerViewProps> = ({
  ledger,
  loading,
  error,
  onRefresh,
  onStartTraining,
}) => {
  const [sideFilter, setSideFilter] = useState<'all' | 'white' | 'black'>('all');
  const [tierFilter, setTierFilter] = useState<'all' | MasteryTier>('all');
  const [query, setQuery] = useState<string>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sparring, setSparring] = useState<SparringConfig | null>(null);

  const filteredEntries = useMemo<OpeningLedgerEntry[]>(() => {
    if (!ledger) return [];
    const q = query.trim().toLowerCase();
    return ledger.entries.filter((entry) => {
      if (sideFilter !== 'all' && entry.opening.side !== sideFilter) return false;
      if (tierFilter !== 'all' && entry.tier !== tierFilter) return false;
      if (
        q &&
        !entry.opening.name.toLowerCase().includes(q) &&
        !entry.opening.eco.toLowerCase().includes(q) &&
        !entry.opening.family.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [ledger, sideFilter, tierFilter, query]);

  if (sparring) {
    return <SparringPane config={sparring} onExit={() => setSparring(null)} />;
  }

  const maxForecastDue = Math.max(1, ...(ledger?.forecast7Days?.map((d) => d.dueCount) ?? [1]));

  return (
    <div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-header__title">Opening record</h1>
          <p className="page-header__sub">
            Mastery tiers, SRS retention stability, per-branch health, and trouble positions across your repertoire.
          </p>
        </div>

        <div className="toolbar-row">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onStartTraining('', 'review')}
            disabled={!ledger || ledger.totalDueNow === 0}
          >
            <Play size={15} aria-hidden="true" />
            <span>Review due ({ledger?.totalDueNow ?? 0})</span>
          </button>
          <button
            type="button"
            className="btn btn--walnut"
            onClick={() => onStartTraining('', 'weak')}
            disabled={!ledger || ledger.topTroubleSpots.length === 0}
          >
            <Target size={15} aria-hidden="true" />
            <span>Drill weak spots ({ledger?.topTroubleSpots.length ?? 0})</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div>
          <div className="stat-strip">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="stat-cell">
                <div className="skeleton" style={{ width: '55%', height: 14 }} />
                <div className="skeleton" style={{ width: '40%', height: 28 }} />
              </div>
            ))}
          </div>
          <div className="skeleton" style={{ height: 340 }} />
        </div>
      ) : error ? (
        <div className="empty-state" role="alert">
          <h3>Could not load your opening record</h3>
          <p>{error}</p>
          <button type="button" className="btn btn--primary" onClick={onRefresh}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : !ledger ? null : (
        <>
          {/* Tabular Summary Strip */}
          <section className="stat-strip" aria-label="Repertoire summary statistics">
            <div className="stat-cell">
              <span className="stat-cell__label">Openings started</span>
              <span className="stat-cell__value tabular">
                {ledger.totalOpeningsStarted} / {ledger.entries.length}
              </span>
              <span className="stat-cell__sub">Curated &amp; personal</span>
            </div>
            <div className="stat-cell">
              <span className="stat-cell__label">Overall mastery</span>
              <span className="stat-cell__value tabular">{ledger.overallMasteryPercent}%</span>
              <span className="stat-cell__sub">Weighted by SRS stability</span>
            </div>
            <div className="stat-cell">
              <span className="stat-cell__label">Due for review</span>
              <span className="stat-cell__value tabular">{ledger.totalDueNow}</span>
              <span className="stat-cell__sub">{ledger.totalPositionsStudied} positions studied</span>
            </div>
            <div className="stat-cell">
              <span className="stat-cell__label">Recall accuracy</span>
              <span className="stat-cell__value tabular">
                {ledger.overallAccuracyPercent !== null ? `${ledger.overallAccuracyPercent}%` : '—'}
              </span>
              <span className="stat-cell__sub">{ledger.reviewsLast7Days} reviews in 7d</span>
            </div>
            <div className="stat-cell">
              <span className="stat-cell__label">Study streak</span>
              <span className="stat-cell__value tabular">
                {ledger.currentStreakDays} {ledger.currentStreakDays === 1 ? 'day' : 'days'}
              </span>
              <span className="stat-cell__sub">Active recall cadence</span>
            </div>
          </section>

          {/* 7-Day Review Forecast & 28-Day Study Consistency */}
          <section className="pacing-grid" aria-label="Review forecast and study consistency">
            <div className="pacing-panel">
              <div className="study-section__head">
                <h2 style={{ fontSize: 'var(--text-md)' }}>7-day review forecast</h2>
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                  Upcoming SRS workload
                </span>
              </div>
              <div className="forecast-bars">
                {(ledger.forecast7Days ?? []).map((day) => {
                  const ratio = day.dueCount === 0 ? 0.04 : Math.max(0.12, day.dueCount / maxForecastDue);
                  return (
                    <div key={day.date} className="forecast-col">
                      <span className="forecast-col__num tabular">{day.dueCount}</span>
                      <div className="forecast-col__track" aria-hidden="true">
                        <div
                          className={`forecast-col__fill ${day.label === 'Today' && day.dueCount > 0 ? 'forecast-col__fill--today' : ''}`}
                          style={{ transform: `scaleY(${ratio})` }}
                        />
                      </div>
                      <span className="forecast-col__day">{day.label === 'Tomorrow' ? 'Tom' : day.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pacing-panel">
              <div className="study-section__head">
                <h2 style={{ fontSize: 'var(--text-md)' }}>28-day study consistency</h2>
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                  Daily completed reviews
                </span>
              </div>
              <div className="activity-grid" role="list" aria-label="28 days of study activity">
                {(ledger.activity28Days ?? []).map((day) => {
                  const level =
                    day.reviews === 0 ? 0 : day.reviews < 6 ? 1 : day.reviews < 18 ? 2 : 3;
                  return (
                    <div
                      key={day.date}
                      role="listitem"
                      className={`activity-cell activity-cell--l${level}`}
                      title={`${day.date}: ${day.reviews} review${day.reviews === 1 ? '' : 's'}`}
                      aria-label={`${day.date}: ${day.reviews} reviews`}
                    />
                  );
                })}
              </div>
            </div>
          </section>

          {/* Filter Row */}
          <div className="toolbar-row" style={{ marginBottom: 16, justifyContent: 'space-between' }}>
            <div className="toolbar-row">
              <div className="segmented" role="group" aria-label="Filter by side">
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

              <select
                className="select"
                aria-label="Filter by mastery tier"
                style={{ width: 'auto', minWidth: 150 }}
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value as 'all' | MasteryTier)}
              >
                <option value="all">All tiers</option>
                <option value="Mastered">Mastered</option>
                <option value="Sharp">Sharp</option>
                <option value="Familiar">Familiar</option>
                <option value="Learning">Learning</option>
                <option value="New">New</option>
              </select>
            </div>

            <input
              type="search"
              className="input"
              style={{ maxWidth: 260 }}
              placeholder="Filter opening or ECO…"
              aria-label="Search openings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {/* Primary Opening Mastery Table */}
          {filteredEntries.length === 0 ? (
            <div className="empty-state">
              <h3>No openings match these filters</h3>
              <p>Clear your side, tier, or search filters to view your full repertoire ledger.</p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSideFilter('all');
                  setTierFilter('all');
                  setQuery('');
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="ledger-wrap">
              <table className="ledger-table">
                <thead>
                  <tr>
                    <th>Opening</th>
                    <th>Tier</th>
                    <th>Mastery</th>
                    <th>Accuracy &amp; retention</th>
                    <th>Queue</th>
                    <th>Last practiced</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEntries.map((entry) => {
                    const isExpanded = expandedId === entry.opening.id;
                    const branches = isExpanded ? flattenVariationBranches(entry.branchTree) : [];
                    return (
                      <React.Fragment key={entry.opening.id}>
                        <tr className="ledger-row">
                          <td>
                            <div className="ledger-opening-title">{entry.opening.name}</div>
                            <div className="ledger-opening-meta">
                              <span className="mono">{entry.opening.eco}</span>{' '}
                              {entry.opening.side === 'white' ? 'White' : 'Black'}{' '}
                              ({entry.opening.lineCount} lines, {entry.opening.maxDepthMoves} moves deep)
                            </div>
                          </td>
                          <td>
                            <span className={tierBadgeClass(entry.tier)}>{entry.tier}</span>
                          </td>
                          <td>
                            <div className="meter-stack">
                              <span className="tabular" style={{ fontWeight: 600 }}>
                                {entry.masteryPercent}%{' '}
                                <span style={{ fontWeight: 400, color: 'var(--color-ink-muted)', fontSize: 'var(--text-xs)' }}>
                                  ({entry.studiedCount}/{entry.opening.trainableNodes})
                                </span>
                              </span>
                              <div className="progress-meter" aria-hidden="true">
                                <div
                                  className={`progress-meter__bar ${
                                    entry.masteryPercent < 35 && entry.studiedCount > 0
                                      ? 'progress-meter__bar--learning'
                                      : ''
                                  }`}
                                  style={{ transform: `scaleX(${entry.masteryPercent / 100})` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="tabular">
                            <div>
                              {entry.accuracyPercent !== null ? `${entry.accuracyPercent}% accuracy` : 'Not studied'}
                            </div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                              {entry.retentionPercent !== null
                                ? `${entry.retentionPercent}% est. recall (${entry.averageStabilityDays}d stability)`
                                : `${entry.newCount} new positions`}
                            </div>
                          </td>
                          <td className="tabular">
                            <div className="meta-row">
                              {entry.dueCount > 0 && (
                                <span className="tag tag--learning">{entry.dueCount} due</span>
                              )}
                              {entry.weakCount > 0 && (
                                <span className="tag tag--error">{entry.weakCount} weak</span>
                              )}
                              {entry.dueCount === 0 && entry.weakCount === 0 && (
                                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                                  {entry.studiedCount > 0 ? 'Caught up' : 'Ready to learn'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                            {formatRelativeDate(entry.lastPracticedAt)}
                          </td>
                          <td>
                            <div className="meta-row">
                              <button
                                type="button"
                                className="btn btn--sm btn--primary"
                                onClick={() =>
                                  onStartTraining(
                                    entry.opening.id,
                                    entry.studiedCount === 0 ? 'learn' : 'review'
                                  )
                                }
                              >
                                {entry.studiedCount === 0 ? 'Learn' : 'Train'}
                              </button>
                              {entry.weakCount > 0 && (
                                <button
                                  type="button"
                                  className="btn btn--sm btn--walnut"
                                  onClick={() => onStartTraining(entry.opening.id, 'weak')}
                                >
                                  Weak spots
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn--sm"
                                aria-expanded={isExpanded}
                                onClick={() => setExpandedId(isExpanded ? null : entry.opening.id)}
                              >
                                {isExpanded ? (
                                  <ChevronDown size={14} aria-hidden="true" />
                                ) : (
                                  <ChevronRight size={14} aria-hidden="true" />
                                )}
                                <span>Tree</span>
                              </button>
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="ledger-expand-row">
                            <td colSpan={7}>
                              <div className="branch-drawer">
                                <div>
                                  <h3 style={{ fontSize: 'var(--text-md)', marginBottom: 10 }}>
                                    Branch mastery tree
                                  </h3>
                                  <div className="branch-tree">
                                    {branches.map((br) => (
                                      <div
                                        key={br.nodeId}
                                        className="branch-item"
                                        style={{ marginLeft: br.depth * 14 }}
                                      >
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
                                          {br.weakCount > 0 && (
                                            <span className="tag tag--error">{br.weakCount} weak</span>
                                          )}
                                          {br.dueCount > 0 && (
                                            <span className="tag tag--learning">{br.dueCount} due</span>
                                          )}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>

                                <div>
                                  <h3 style={{ fontSize: 'var(--text-md)', marginBottom: 10 }}>
                                    Trouble positions ({entry.troubleSpots.length})
                                  </h3>
                                  {entry.troubleSpots.length === 0 ? (
                                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                                      No weak positions flagged in this opening yet.
                                    </p>
                                  ) : (
                                    <div className="branch-tree">
                                      {entry.troubleSpots.slice(0, 6).map((spot) => (
                                        <div key={spot.nodeId} className="branch-item">
                                          <div style={{ minWidth: 0 }}>
                                            <div className="branch-item__name">
                                              Move {Math.ceil(spot.ply / 2)}:{' '}
                                              <span className="mono">{spot.san}</span>
                                              {spot.variationName ? ` (${spot.variationName})` : ''}
                                            </div>
                                            <div className="trouble-row__line mono">
                                              {spot.lineSummary}
                                            </div>
                                          </div>
                                          <button
                                            type="button"
                                            className="btn btn--sm btn--walnut"
                                            onClick={() =>
                                              onStartTraining(entry.opening.id, 'weak', spot.nodeId)
                                            }
                                          >
                                            Drill
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Global Trouble Spots Section */}
          <section className="trouble-section" aria-label="Priority trouble positions">
            <div className="trouble-section__head">
              <div>
                <h2 style={{ fontSize: 'var(--text-lg)' }}>Priority trouble positions</h2>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                  Lowest-stability positions across your entire repertoire, ranked by urgency.
                </p>
              </div>
              {ledger.topTroubleSpots.length > 0 && (
                <button
                  type="button"
                  className="btn btn--sm btn--walnut"
                  onClick={() => onStartTraining('', 'weak')}
                >
                  <AlertTriangle size={14} aria-hidden="true" />
                  <span>Drill all trouble spots</span>
                </button>
              )}
            </div>

            {ledger.topTroubleSpots.length === 0 ? (
              <div className="empty-state">
                <h3>No trouble positions right now</h3>
                <p>
                  Positions you miss during reviews automatically appear here so you can drill them directly.
                </p>
              </div>
            ) : (
              <div className="trouble-list">
                {ledger.topTroubleSpots.map((spot) => (
                  <div key={spot.nodeId} className="trouble-row">
                    <div className="trouble-row__info">
                      <span className="trouble-row__title">
                        {spot.openingName}: play <span className="mono">{spot.san}</span>
                        {spot.variationName ? ` (${spot.variationName})` : ''}
                      </span>
                      <span className="trouble-row__line mono">{spot.lineSummary}</span>
                    </div>

                    <div className="meta-row">
                      <span className="tag tag--error tabular">
                        {spot.accuracy}% accuracy ({spot.wrongCount} misses)
                      </span>
                      <span className="tag tabular">Mastery {spot.masteryScore}%</span>
                      <button
                        type="button"
                        className="btn btn--sm btn--primary"
                        onClick={() => onStartTraining(spot.openingId, 'weak', spot.nodeId)}
                      >
                        Drill now
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <GameSyncPanel
            onDrillNode={onStartTraining}
            onSparSideline={(item) =>
              setSparring({
                title: `${item.openingName} vs ${item.opponentMoveSan}`,
                subtitle: `Unbooked sideline after ${item.lineSummary}.`,
                startFen: item.fenAfterOpponent,
                playerSide: item.side,
              })
            }
            onLedgerUpdated={onRefresh}
          />
        </>
      )}
    </div>
  );
};
