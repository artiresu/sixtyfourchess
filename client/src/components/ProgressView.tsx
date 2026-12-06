import React, { useState } from 'react';
import { AlertTriangle, Play, RefreshCw } from 'lucide-react';
import { GameSyncPanel } from './GameSyncPanel';
import { SparringPane, type SparringConfig } from './SparringPane';
import type { LedgerOverview } from '../../../shared/src/types.js';
import type { TrainMode } from './TrainerView';

export type ProgressTab = 'overview' | 'trouble' | 'sync';

interface ProgressViewProps {
  ledger: LedgerOverview | null;
  loading: boolean;
  error: string | null;
  activeTab: ProgressTab;
  onSyncTab: (tab: ProgressTab) => void;
  onRefresh: () => void;
  onStartPractice: (openingId: string, mode: TrainMode, nodeId?: string) => void;
}

export const ProgressView: React.FC<ProgressViewProps> = ({
  ledger,
  loading,
  error,
  activeTab,
  onSyncTab,
  onRefresh,
  onStartPractice,
}) => {
  const [sparring, setSparring] = useState<SparringConfig | null>(null);

  if (sparring) {
    return <SparringPane config={sparring} onExit={() => setSparring(null)} />;
  }

  const maxForecastDue = Math.max(1, ...(ledger?.forecast7Days?.map((d) => d.dueCount) ?? [1]));

  return (
    <div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-header__title">Progress</h1>
          <p className="page-header__sub">
            Review pacing, retention streaks, priority trouble spots, and real-game sync.
          </p>
        </div>

        <div className="segmented" role="tablist" aria-label="Progress sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            className={`segmented__btn ${activeTab === 'overview' ? 'segmented__btn--active' : ''}`}
            onClick={() => onSyncTab('overview')}
          >
            Overview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trouble'}
            className={`segmented__btn ${activeTab === 'trouble' ? 'segmented__btn--active' : ''}`}
            onClick={() => onSyncTab('trouble')}
          >
            Trouble spots ({ledger?.topTroubleSpots.length ?? 0})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sync'}
            className={`segmented__btn ${activeTab === 'sync' ? 'segmented__btn--active' : ''}`}
            onClick={() => onSyncTab('sync')}
          >
            Sync games
          </button>
        </div>
      </div>

      {loading ? (
        <div className="skeleton" style={{ height: 300 }} />
      ) : error ? (
        <div className="empty-state" role="alert">
          <h3>Could not load progress data</h3>
          <p>{error}</p>
          <button type="button" className="btn btn--primary" onClick={onRefresh}>
            <RefreshCw size={15} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : !ledger ? null : (
        <>
          <section className="stat-strip stat-strip--4" aria-label="Key study statistics">
            <div className="stat-cell">
              <span className="stat-cell__label">Overall mastery</span>
              <span className="stat-cell__value tabular">{ledger.overallMasteryPercent}%</span>
              <span className="stat-cell__sub">
                {ledger.totalOpeningsStarted} of {ledger.entries.length} openings started
              </span>
            </div>
            <div className="stat-cell">
              <span className="stat-cell__label">Recall accuracy</span>
              <span className="stat-cell__value tabular">
                {ledger.overallAccuracyPercent !== null ? `${ledger.overallAccuracyPercent}%` : '—'}
              </span>
              <span className="stat-cell__sub">{ledger.reviewsLast7Days} reviews in 7d</span>
            </div>
            <div className="stat-cell">
              <span className="stat-cell__label">Due today</span>
              <span className="stat-cell__value tabular">{ledger.totalDueNow}</span>
              <span className="stat-cell__sub">{ledger.totalPositionsStudied} positions tracked</span>
            </div>
            <div className="stat-cell">
              <span className="stat-cell__label">Study streak</span>
              <span className="stat-cell__value tabular">
                {ledger.currentStreakDays} {ledger.currentStreakDays === 1 ? 'day' : 'days'}
              </span>
              <span className="stat-cell__sub">Daily recall cadence</span>
            </div>
          </section>

          {activeTab === 'overview' && (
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
                    const ratio =
                      day.dueCount === 0 ? 0.04 : Math.max(0.12, day.dueCount / maxForecastDue);
                    return (
                      <div key={day.date} className="forecast-col">
                        <span className="forecast-col__num tabular">{day.dueCount}</span>
                        <div className="forecast-col__track" aria-hidden="true">
                          <div
                            className={`forecast-col__fill ${
                              day.label === 'Today' && day.dueCount > 0 ? 'forecast-col__fill--today' : ''
                            }`}
                            style={{ transform: `scaleY(${ratio})` }}
                          />
                        </div>
                        <span className="forecast-col__day">
                          {day.label === 'Tomorrow' ? 'Tom' : day.label}
                        </span>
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
          )}

          {activeTab === 'trouble' && (
            <section aria-label="Priority trouble positions">
              {ledger.topTroubleSpots.length === 0 ? (
                <div className="empty-state">
                  <h3>No trouble positions right now</h3>
                  <p>
                    Positions you miss during reviews automatically appear here so you can drill them directly.
                  </p>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => onStartPractice('', 'review')}
                  >
                    <Play size={15} aria-hidden="true" />
                    <span>Start daily review</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="toolbar-row" style={{ marginBottom: 12, justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn--sm btn--walnut"
                      onClick={() => onStartPractice('', 'weak')}
                    >
                      <AlertTriangle size={14} aria-hidden="true" />
                      <span>Drill all trouble spots</span>
                    </button>
                  </div>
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
                          <button
                            type="button"
                            className="btn btn--sm btn--primary"
                            onClick={() => onStartPractice(spot.openingId, 'weak', spot.nodeId)}
                          >
                            Drill
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {activeTab === 'sync' && (
            <GameSyncPanel
              onDrillNode={onStartPractice}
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
          )}
        </>
      )}
    </div>
  );
};
