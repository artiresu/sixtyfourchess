import React, { useState } from 'react';
import { ExternalLink, Play, Search, Target } from 'lucide-react';
import { api } from '../lib/api';
import type { GameSyncReport, OpponentSidelineItem } from '../../../shared/src/types.js';
import type { TrainMode } from './TrainerView';

interface GameSyncPanelProps {
  onDrillNode: (openingId: string, mode: TrainMode, nodeId?: string) => void;
  onSparSideline: (item: OpponentSidelineItem) => void;
  onLedgerUpdated: () => void;
}

export const GameSyncPanel: React.FC<GameSyncPanelProps> = ({
  onDrillNode,
  onSparSideline,
  onLedgerUpdated,
}) => {
  const [platform, setPlatform] = useState<'lichess' | 'chesscom'>('lichess');
  const [username, setUsername] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<GameSyncReport | null>(null);
  const [flaggingId, setFlaggingId] = useState<string | null>(null);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.analyzeExternalGames({
        platform,
        username: username.trim(),
        maxGames: 25,
      });
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to scan games');
    } finally {
      setBusy(false);
    }
  };

  const handleFlagAndDrill = async (openingId: string, nodeId: string) => {
    setFlaggingId(nodeId);
    try {
      await api.flagWeakSpot(openingId, nodeId);
      onLedgerUpdated();
      onDrillNode(openingId, 'weak', nodeId);
    } catch {
      onDrillNode(openingId, 'weak', nodeId);
    } finally {
      setFlaggingId(null);
    }
  };

  return (
    <section className="trouble-section" aria-label="Chess.com and Lichess repertoire gap finder">
      <div className="trouble-section__head">
        <div>
          <h2 style={{ fontSize: 'var(--text-lg)' }}>Repertoire gap finder (Lichess &amp; Chess.com)</h2>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
            Scan your last 25 real games to spot where you went off-book and which opponent sidelines surprise you most.
          </p>
        </div>
      </div>

      <div className="study-panel">
        <div className="study-section">
          <form className="toolbar-row" onSubmit={handleAnalyze}>
            <div className="segmented" role="group" aria-label="Chess platform">
              <button
                type="button"
                className={`segmented__btn ${platform === 'lichess' ? 'segmented__btn--active' : ''}`}
                onClick={() => setPlatform('lichess')}
              >
                Lichess
              </button>
              <button
                type="button"
                className={`segmented__btn ${platform === 'chesscom' ? 'segmented__btn--active' : ''}`}
                onClick={() => setPlatform('chesscom')}
              >
                Chess.com
              </button>
            </div>

            <input
              type="text"
              className="input"
              style={{ maxWidth: 260 }}
              placeholder={platform === 'lichess' ? 'Lichess username…' : 'Chess.com username…'}
              aria-label="External chess username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />

            <button type="submit" className="btn btn--primary" disabled={busy}>
              <Search size={15} aria-hidden="true" />
              <span>{busy ? 'Scanning games…' : 'Scan recent games'}</span>
            </button>
          </form>

          {error && (
            <div className="alert-banner alert-banner--error" role="alert">
              {error}
            </div>
          )}

          {report && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="alert-banner alert-banner--info tabular">
                Scanned {report.gamesScanned} recent {report.platform === 'lichess' ? 'Lichess' : 'Chess.com'} games for{' '}
                <strong>{report.username}</strong>: {report.matchedGames} matched openings in your repertoire.
              </div>

              <div className="branch-drawer" style={{ padding: 0 }}>
                <div>
                  <h3 style={{ fontSize: 'var(--text-md)', marginBottom: 8 }}>
                    Where you deviated ({report.playerDeviations.length})
                  </h3>
                  {report.playerDeviations.length === 0 ? (
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                      No repertoire deviations found in matched games.
                    </p>
                  ) : (
                    <div className="branch-tree">
                      {report.playerDeviations.map((dev) => (
                        <div key={`${dev.nodeId}-${dev.playedSan}`} className="branch-item">
                          <div style={{ minWidth: 0 }}>
                            <div className="branch-item__name">
                              {dev.openingName}: played <span className="mono">{dev.playedSan}</span> instead of{' '}
                              <span className="mono">{dev.expectedSan}</span>
                            </div>
                            <div className="trouble-row__line mono">
                              {dev.lineSummary} ({dev.occurrences}x, vs {dev.sampleOpponent})
                            </div>
                          </div>
                          <div className="meta-row">
                            {dev.sampleGameUrl && (
                              <a
                                href={dev.sampleGameUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="btn btn--sm"
                                aria-label="View game"
                              >
                                <ExternalLink size={13} aria-hidden="true" />
                              </a>
                            )}
                            <button
                              type="button"
                              className="btn btn--sm btn--primary"
                              disabled={flaggingId === dev.nodeId}
                              onClick={() => void handleFlagAndDrill(dev.openingId, dev.nodeId)}
                            >
                              <Target size={13} aria-hidden="true" />
                              <span>Drill</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 style={{ fontSize: 'var(--text-md)', marginBottom: 8 }}>
                    Unbooked opponent sidelines ({report.opponentSidelines.length})
                  </h3>
                  {report.opponentSidelines.length === 0 ? (
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                      Every opponent move in matched games was already covered in your book.
                    </p>
                  ) : (
                    <div className="branch-tree">
                      {report.opponentSidelines.map((side) => (
                        <div key={`${side.openingId}-${side.opponentMoveUci}-${side.ply}`} className="branch-item">
                          <div style={{ minWidth: 0 }}>
                            <div className="branch-item__name">
                              {side.openingName}: opponent played <span className="mono">{side.opponentMoveSan}</span>
                            </div>
                            <div className="trouble-row__line mono">
                              After {side.lineSummary} ({side.occurrences}x)
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn--sm btn--walnut"
                            onClick={() => onSparSideline(side)}
                          >
                            <Play size={13} aria-hidden="true" />
                            <span>Spar</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
