import React, { useState } from 'react';
import { Moon, Play, Sun } from 'lucide-react';
import { ChessBoard } from './ChessBoard';
import { api } from '../lib/api';
import type { UserProfile } from '../../../shared/src/types.js';
import type { AppTheme } from './TopBar';

interface AuthLandingProps {
  theme: AppTheme;
  onToggleTheme: () => void;
  onAuthenticated: (user: UserProfile) => void;
}

// Iconic Italian Fried Liver / Two Knights tactical tension position:
// 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 4.Ng5 d5 5.exd5 Na5 6.Bb5+ c6 7.dxc6 bxc6 8.Qf3
const PREVIEW_FEN = 'r1bqkb1r/p4ppp/2p2n2/nB2p1N1/8/5Q2/PPPP1PPP/RNB1K2R b KQkq - 1 8';

export const AuthLanding: React.FC<AuthLandingProps> = ({
  theme,
  onToggleTheme,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.register(email, password, displayName);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.loginDemo();
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load demo account');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <header className="auth-header">
        <div className="container auth-header__inner">
          <div className="brand-mark">
            <span className="brand-mark__emblem" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <rect x="1.5" y="1.5" width="5.75" height="5.75" rx="1.2" />
                <rect x="8.75" y="1.5" width="5.75" height="5.75" rx="1.2" opacity="0.32" />
                <rect x="1.5" y="8.75" width="5.75" height="5.75" rx="1.2" opacity="0.32" />
                <rect x="8.75" y="8.75" width="5.75" height="5.75" rx="1.2" />
              </svg>
            </span>
            <span className="brand-mark__title">SixtyFour</span>
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={onToggleTheme}
            aria-label={
              theme === 'light' || theme === 'ivory' || theme === 'rose'
                ? 'Switch to dark study mode'
                : 'Switch to parchment mode'
            }
          >
            {theme === 'light' || theme === 'ivory' || theme === 'rose' ? (
              <Moon size={16} aria-hidden="true" />
            ) : (
              <Sun size={16} aria-hidden="true" />
            )}
            <span>
              {theme === 'light' || theme === 'ivory' || theme === 'rose' ? 'Dark study' : 'Parchment'}
            </span>
          </button>
        </div>
      </header>

      <main className="auth-main">
        <div className="container auth-grid">
          <section className="auth-editorial">
            <h1 className="auth-editorial__headline">
              Drill deep chess openings until every reply is instinct.
            </h1>
            <p className="auth-editorial__lead">
              Position-level opening drills, free Stockfish 18 Chess.com and Lichess game review, live multi-line board analysis, and persistent mastery tracking.
            </p>

            <div className="auth-preview-wrap">
              <ChessBoard
                fen={PREVIEW_FEN}
                orientation="white"
                interactive={false}
                lastMoveUci="d1f3"
                arrows={[{ from: 'd1', to: 'f3', kind: 'best' }]}
                ariaLabel="Italian Game Two Knights position preview"
              />
              <div className="auth-preview-caption">
                <h2>Italian Game, Polerio Mainline</h2>
                <p className="mono">
                  1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 4.Ng5 d5 5.exd5 Na5 6.Bb5+ c6 7.dxc6 bxc6 8.Qf3!
                </p>
                <p>
                  Seven flagship 12-move repertoires ship ready to drill alongside your own PGN studies, custom branches, and unlimited free game review.
                </p>
              </div>
            </div>
          </section>

          <section className="auth-panel" aria-label="Account access">
            <div className="auth-panel__head">
              <h2>{mode === 'login' ? 'Sign in to your study' : 'Create your opening study'}</h2>
              <p>Your spaced-repetition schedule and mastery record sync across devices.</p>
            </div>

            <div className="segmented" role="tablist" aria-label="Authentication mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={`segmented__btn ${mode === 'login' ? 'segmented__btn--active' : ''}`}
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={`segmented__btn ${mode === 'register' ? 'segmented__btn--active' : ''}`}
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
              >
                Create account
              </button>
            </div>

            {error && (
              <div className="alert-banner alert-banner--error" role="alert">
                {error}
              </div>
            )}

            <form className="auth-form" onSubmit={handleSubmit}>
              {mode === 'register' && (
                <label className="field">
                  <span className="field__label">Player name</span>
                  <input
                    className="input"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Clara Vance"
                    required
                    minLength={2}
                  />
                </label>
              )}

              <label className="field">
                <span className="field__label">Email</span>
                <input
                  className="input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@chessclub.org"
                  required
                  autoComplete="email"
                />
              </label>

              <label className="field">
                <span className="field__label">Password</span>
                <input
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  required
                  minLength={6}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                />
              </label>

              <button type="submit" className="btn btn--primary btn--full" disabled={busy}>
                {busy
                  ? 'Opening study…'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
            </form>

            <div className="auth-divider">or explore immediately</div>

            <button
              type="button"
              className="btn btn--walnut btn--full"
              onClick={handleDemo}
              disabled={busy}
            >
              <Play size={15} aria-hidden="true" />
              <span>Open demo study</span>
            </button>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)', textAlign: 'center' }}>
              Includes a pre-seeded mastery ledger across four openings.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
};
