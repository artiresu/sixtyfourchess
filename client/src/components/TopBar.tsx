import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  LogOut,
  RotateCcw,
  ScanSearch,
  Settings,
  Swords,
} from 'lucide-react';
import type { UserProfile } from '../../../shared/src/types.js';
import type { EngineDepthPreset, EngineTier } from '../lib/stockfish';

export type AppRoute = 'openings' | 'practice' | 'analyze' | 'progress';
export type AppTheme = 'light' | 'ivory' | 'rose' | 'dark' | 'midnight' | 'forest';
export type BoardPalette = 'baize' | 'walnut' | 'slate' | 'tournament' | 'ocean' | 'mahogany';
export type PieceStyle = 'classic' | 'contrast' | 'woodcut';
export type FontStyle = 'editorial' | 'modern';
export type CornerStyle = 'rounded' | 'sharp';
export type BoardSize = 'compact' | 'standard' | 'large';
export type LayoutWidth = 'focused' | 'wide' | 'full';

const APP_THEMES: Array<{ id: AppTheme; label: string }> = [
  { id: 'light', label: 'Parchment' },
  { id: 'ivory', label: 'Ivory' },
  { id: 'rose', label: 'Sakura' },
  { id: 'dark', label: 'Dark study' },
  { id: 'midnight', label: 'Midnight' },
  { id: 'forest', label: 'Forest' },
];

const BOARD_PALETTES: Array<{ id: BoardPalette; label: string }> = [
  { id: 'baize', label: 'Baize' },
  { id: 'walnut', label: 'Walnut' },
  { id: 'slate', label: 'Slate' },
  { id: 'tournament', label: 'Tournament' },
  { id: 'ocean', label: 'Ocean' },
  { id: 'mahogany', label: 'Mahogany' },
];

interface TopBarProps {
  user: UserProfile;
  route: AppRoute;
  dueCount: number;
  theme: AppTheme;
  boardPalette: BoardPalette;
  pieceStyle: PieceStyle;
  fontStyle: FontStyle;
  cornerStyle: CornerStyle;
  boardSize: BoardSize;
  layoutWidth: LayoutWidth;
  showCoords: boolean;
  premovesEnabled: boolean;
  muted: boolean;
  animationsEnabled: boolean;
  engineTier: EngineTier;
  engineDepth: EngineDepthPreset;
  onNavigate: (route: AppRoute) => void;
  onSetTheme: (theme: AppTheme) => void;
  onSetBoardPalette: (palette: BoardPalette) => void;
  onSetPieceStyle: (style: PieceStyle) => void;
  onSetFontStyle: (font: FontStyle) => void;
  onSetCornerStyle: (corners: CornerStyle) => void;
  onSetBoardSize: (size: BoardSize) => void;
  onSetLayoutWidth: (width: LayoutWidth) => void;
  onToggleCoords: () => void;
  onTogglePremoves: () => void;
  onToggleMuted: () => void;
  onToggleAnimations: () => void;
  onSetEngineTier: (tier: EngineTier) => void;
  onSetEngineDepth: (depth: EngineDepthPreset) => void;
  onResetAppearance: () => void;
  onLogout: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  user,
  route,
  dueCount,
  theme,
  boardPalette,
  pieceStyle,
  fontStyle,
  cornerStyle,
  boardSize,
  layoutWidth,
  showCoords,
  premovesEnabled,
  muted,
  animationsEnabled,
  engineTier,
  engineDepth,
  onNavigate,
  onSetTheme,
  onSetBoardPalette,
  onSetPieceStyle,
  onSetFontStyle,
  onSetCornerStyle,
  onSetBoardSize,
  onSetLayoutWidth,
  onToggleCoords,
  onTogglePremoves,
  onToggleMuted,
  onToggleAnimations,
  onSetEngineTier,
  onSetEngineDepth,
  onResetAppearance,
  onLogout,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'themes' | 'board'>('themes');
  const settingsWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!settingsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (settingsWrapRef.current && !settingsWrapRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen]);

  return (
    <>
      <header className="topbar">
        <div className="container topbar__inner">
          <button
            type="button"
            className="brand-mark"
            onClick={() => onNavigate('openings')}
            aria-label="SixtyFour home"
          >
            <span className="brand-mark__emblem" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <rect x="1.5" y="1.5" width="5.75" height="5.75" rx="1.2" />
                <rect x="8.75" y="1.5" width="5.75" height="5.75" rx="1.2" opacity="0.32" />
                <rect x="1.5" y="8.75" width="5.75" height="5.75" rx="1.2" opacity="0.32" />
                <rect x="8.75" y="8.75" width="5.75" height="5.75" rx="1.2" />
              </svg>
            </span>
            <span className="brand-mark__title">SixtyFour</span>
          </button>

          <nav className="nav-tabs nav-tabs--desktop" aria-label="Primary sections">
            <button
              type="button"
              className={`nav-tab ${route === 'openings' ? 'nav-tab--active' : ''}`}
              onClick={() => onNavigate('openings')}
              aria-current={route === 'openings' ? 'page' : undefined}
            >
              <BookOpen size={16} aria-hidden="true" />
              <span>Openings</span>
            </button>

            <button
              type="button"
              className={`nav-tab ${route === 'practice' ? 'nav-tab--active' : ''}`}
              onClick={() => onNavigate('practice')}
              aria-current={route === 'practice' ? 'page' : undefined}
            >
              <Swords size={16} aria-hidden="true" />
              <span>Practice</span>
              {dueCount > 0 && <span className="nav-badge">{dueCount}</span>}
            </button>

            <button
              type="button"
              className={`nav-tab ${route === 'analyze' ? 'nav-tab--active' : ''}`}
              onClick={() => onNavigate('analyze')}
              aria-current={route === 'analyze' ? 'page' : undefined}
            >
              <ScanSearch size={16} aria-hidden="true" />
              <span>Analyze</span>
            </button>

            <button
              type="button"
              className={`nav-tab ${route === 'progress' ? 'nav-tab--active' : ''}`}
              onClick={() => onNavigate('progress')}
              aria-current={route === 'progress' ? 'page' : undefined}
            >
              <BarChart3 size={16} aria-hidden="true" />
              <span>Progress</span>
            </button>
          </nav>

          <div className="topbar__actions">
            <div className="settings-anchor" ref={settingsWrapRef}>
              <button
                type="button"
                className={`icon-btn ${settingsOpen ? 'icon-btn--active' : ''}`}
                onClick={() => setSettingsOpen((o) => !o)}
                aria-expanded={settingsOpen}
                aria-haspopup="dialog"
                aria-label="Study settings"
                title="Settings & Themes"
              >
                <Settings size={16} aria-hidden="true" />
                <span className="settings-btn-label">Settings</span>
              </button>

              {settingsOpen && (
                <div className="settings-popover" role="dialog" aria-label="Study settings">
                  <div className="settings-popover__head">
                    <div className="settings-popover__head-row">
                      <div>
                        <h2 style={{ fontSize: 'var(--text-md)' }}>Settings</h2>
                        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                          {user.displayName}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={onResetAppearance}
                        title="Reset appearance to defaults"
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                    </div>

                    <div className="segmented" role="tablist" aria-label="Settings sections" style={{ width: '100%' }}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={settingsTab === 'themes'}
                        className={`segmented__btn ${settingsTab === 'themes' ? 'segmented__btn--active' : ''}`}
                        style={{ flex: 1 }}
                        onClick={() => setSettingsTab('themes')}
                      >
                        Themes &amp; UI
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={settingsTab === 'board'}
                        className={`segmented__btn ${settingsTab === 'board' ? 'segmented__btn--active' : ''}`}
                        style={{ flex: 1 }}
                        onClick={() => setSettingsTab('board')}
                      >
                        Board &amp; Engine
                      </button>
                    </div>
                  </div>

                  <div className="settings-popover__body">
                    {settingsTab === 'themes' ? (
                      <>
                        <div className="settings-group">
                          <span className="field__label">App theme</span>
                          <div className="swatch-grid" role="group" aria-label="App theme">
                            {APP_THEMES.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className={`swatch-btn ${theme === item.id ? 'swatch-btn--active' : ''}`}
                                onClick={() => onSetTheme(item.id)}
                                aria-pressed={theme === item.id}
                              >
                                <span
                                  className={`theme-swatch theme-swatch--${item.id}`}
                                  aria-hidden="true"
                                >
                                  <span className="theme-swatch__accent" />
                                </span>
                                <span className="swatch-btn__label">{item.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="settings-group">
                          <span className="field__label">Board surface</span>
                          <div className="swatch-grid" role="group" aria-label="Board surface">
                            {BOARD_PALETTES.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className={`swatch-btn ${boardPalette === item.id ? 'swatch-btn--active' : ''}`}
                                onClick={() => onSetBoardPalette(item.id)}
                                aria-pressed={boardPalette === item.id}
                              >
                                <span
                                  className={`board-swatch board-swatch--${item.id}`}
                                  aria-hidden="true"
                                />
                                <span className="swatch-btn__label">{item.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="settings-group">
                          <span className="field__label">Typography</span>
                          <div className="segmented" role="group" aria-label="Typography style">
                            <button
                              type="button"
                              className={`segmented__btn ${fontStyle === 'editorial' ? 'segmented__btn--active' : ''}`}
                              style={{ flex: 1 }}
                              onClick={() => onSetFontStyle('editorial')}
                            >
                              Editorial serif
                            </button>
                            <button
                              type="button"
                              className={`segmented__btn ${fontStyle === 'modern' ? 'segmented__btn--active' : ''}`}
                              style={{ flex: 1 }}
                              onClick={() => onSetFontStyle('modern')}
                            >
                              Modern sans
                            </button>
                          </div>
                        </div>

                        <div className="settings-group">
                          <span className="field__label">Corners</span>
                          <div className="segmented" role="group" aria-label="Corner radius style">
                            <button
                              type="button"
                              className={`segmented__btn ${cornerStyle === 'rounded' ? 'segmented__btn--active' : ''}`}
                              style={{ flex: 1 }}
                              onClick={() => onSetCornerStyle('rounded')}
                            >
                              Rounded
                            </button>
                            <button
                              type="button"
                              className={`segmented__btn ${cornerStyle === 'sharp' ? 'segmented__btn--active' : ''}`}
                              style={{ flex: 1 }}
                              onClick={() => onSetCornerStyle('sharp')}
                            >
                              Crisp
                            </button>
                          </div>
                        </div>

                        <div className="settings-group">
                          <span className="field__label">Board size</span>
                          <div className="segmented" role="group" aria-label="Board display size">
                            {(
                              [
                                ['compact', 'Compact'],
                                ['standard', 'Standard'],
                                ['large', 'Large'],
                              ] as const
                            ).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                className={`segmented__btn ${boardSize === val ? 'segmented__btn--active' : ''}`}
                                style={{ flex: 1 }}
                                onClick={() => onSetBoardSize(val)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="settings-group">
                          <span className="field__label">Page width</span>
                          <div className="segmented" role="group" aria-label="Page width">
                            {(
                              [
                                ['focused', 'Focused'],
                                ['wide', 'Wide'],
                                ['full', 'Full'],
                              ] as const
                            ).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                className={`segmented__btn ${layoutWidth === val ? 'segmented__btn--active' : ''}`}
                                style={{ flex: 1 }}
                                onClick={() => onSetLayoutWidth(val)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="settings-group">
                          <span className="field__label">Piece finish</span>
                          <div className="segmented" role="group" aria-label="Piece style">
                            {(
                              [
                                ['classic', 'Classic'],
                                ['contrast', 'Contrast'],
                                ['woodcut', 'Woodcut'],
                              ] as const
                            ).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                className={`segmented__btn ${pieceStyle === val ? 'segmented__btn--active' : ''}`}
                                style={{ flex: 1 }}
                                onClick={() => onSetPieceStyle(val)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <label className="switch-row">
                          <span>Premoves</span>
                          <input
                            type="checkbox"
                            className="toggle-checkbox"
                            checked={premovesEnabled}
                            onChange={onTogglePremoves}
                          />
                        </label>

                        <label className="switch-row">
                          <span>Board coordinates</span>
                          <input
                            type="checkbox"
                            className="toggle-checkbox"
                            checked={showCoords}
                            onChange={onToggleCoords}
                          />
                        </label>

                        <label className="switch-row">
                          <span>Piece move animations</span>
                          <input
                            type="checkbox"
                            className="toggle-checkbox"
                            checked={animationsEnabled}
                            onChange={onToggleAnimations}
                          />
                        </label>

                        <label className="switch-row">
                          <span>Board move audio</span>
                          <input
                            type="checkbox"
                            className="toggle-checkbox"
                            checked={!muted}
                            onChange={onToggleMuted}
                          />
                        </label>

                        <div className="settings-group">
                          <span className="field__label">Stockfish 18 engine</span>
                          <div className="segmented" role="group" aria-label="Stockfish engine tier">
                            <button
                              type="button"
                              className={`segmented__btn ${engineTier === 'lite' ? 'segmented__btn--active' : ''}`}
                              style={{ flex: 1 }}
                              onClick={() => onSetEngineTier('lite')}
                            >
                              Lite (7 MB)
                            </button>
                            <button
                              type="button"
                              className={`segmented__btn ${engineTier === 'full' ? 'segmented__btn--active' : ''}`}
                              style={{ flex: 1 }}
                              onClick={() => onSetEngineTier('full')}
                            >
                              Full NNUE
                            </button>
                          </div>
                          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                            {engineTier === 'full'
                              ? 'Max strength (~108 MB NNUE, multi-thread on desktop). GPLv3.'
                              : 'Fast ~3100+ Elo WASM (7 MB, ideal for mobile). GPLv3.'}
                          </span>
                        </div>

                        <div className="settings-group">
                          <span className="field__label">Default analysis depth</span>
                          <div className="segmented" role="group" aria-label="Stockfish analysis depth">
                            {(
                              [
                                [12, 'Fast (12)'],
                                [16, 'Strong (16)'],
                                [20, 'Deep (20)'],
                              ] as const
                            ).map(([d, label]) => (
                              <button
                                key={d}
                                type="button"
                                className={`segmented__btn ${engineDepth === d ? 'segmented__btn--active' : ''}`}
                                style={{ flex: 1 }}
                                onClick={() => onSetEngineDepth(d)}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="icon-btn"
              onClick={onLogout}
              aria-label="Sign out"
              title={`Sign out (${user.displayName})`}
            >
              <LogOut size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Clean 4-Tab Mobile Bottom Bar */}
      <nav className="mobile-bottom-nav mobile-bottom-nav--4" aria-label="Mobile sections">
        <button
          type="button"
          className={`mobile-tab ${route === 'openings' ? 'mobile-tab--active' : ''}`}
          onClick={() => onNavigate('openings')}
          aria-current={route === 'openings' ? 'page' : undefined}
        >
          <BookOpen size={18} aria-hidden="true" />
          <span>Openings</span>
        </button>

        <button
          type="button"
          className={`mobile-tab ${route === 'practice' ? 'mobile-tab--active' : ''}`}
          onClick={() => onNavigate('practice')}
          aria-current={route === 'practice' ? 'page' : undefined}
        >
          <span className="mobile-tab__icon-wrap">
            <Swords size={18} aria-hidden="true" />
            {dueCount > 0 && <span className="mobile-tab__badge">{dueCount > 99 ? '99+' : dueCount}</span>}
          </span>
          <span>Practice</span>
        </button>

        <button
          type="button"
          className={`mobile-tab ${route === 'analyze' ? 'mobile-tab--active' : ''}`}
          onClick={() => onNavigate('analyze')}
          aria-current={route === 'analyze' ? 'page' : undefined}
        >
          <ScanSearch size={18} aria-hidden="true" />
          <span>Analyze</span>
        </button>

        <button
          type="button"
          className={`mobile-tab ${route === 'progress' ? 'mobile-tab--active' : ''}`}
          onClick={() => onNavigate('progress')}
          aria-current={route === 'progress' ? 'page' : undefined}
        >
          <BarChart3 size={18} aria-hidden="true" />
          <span>Progress</span>
        </button>
      </nav>
    </>
  );
};
