import React, { useCallback, useEffect, useState } from 'react';
import { AuthLanding } from './components/AuthLanding';
import {
  TopBar,
  type AppRoute,
  type AppTheme,
  type BoardPalette,
  type BoardSize,
  type CornerStyle,
  type FontStyle,
  type LayoutWidth,
  type PieceStyle,
} from './components/TopBar';
import { OpeningsHubView, type OpeningSubTab } from './components/OpeningsHubView';
import { PracticeView, type PracticeTab } from './components/PracticeView';
import { GameAnalysisView } from './components/GameAnalysisView';
import { ProgressView, type ProgressTab } from './components/ProgressView';
import type { TrainMode } from './components/TrainerView';
import { api } from './lib/api';
import { boardAudio } from './lib/sound';
import { stockfish, type EngineDepthPreset, type EngineTier } from './lib/stockfish';
import type { LedgerOverview, OpeningSummary, UserProfile } from '../../shared/src/types.js';

interface UrlState {
  route: AppRoute;
  openingId: string;
  openingTab: OpeningSubTab;
  lessonId: string;
  practiceTab: PracticeTab;
  progressTab: ProgressTab;
  nodeId?: string;
}

function readUrlState(): UrlState {
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('view');

  // Gracefully map legacy URLs (`learn`, `train`, `scenarios`, `ledger`, `repertoire`) to the clean 3-tab structure
  let route: AppRoute = 'openings';
  let practiceTab: PracticeTab = 'review';
  let openingTab: OpeningSubTab = 'lessons';
  let progressTab: ProgressTab = 'overview';

  if (rawView === 'practice' || rawView === 'train') {
    route = 'practice';
    const rawPt = params.get('tab') || params.get('mode');
    if (rawPt === 'weak') practiceTab = 'weak';
    else if (rawPt === 'scenarios') practiceTab = 'scenarios';
    else practiceTab = 'review';
  } else if (rawView === 'scenarios') {
    route = 'practice';
    practiceTab = 'scenarios';
  } else if (rawView === 'analyze' || rawView === 'analysis') {
    route = 'analyze';
  } else if (rawView === 'progress' || rawView === 'ledger') {
    route = 'progress';
    const rawPg = params.get('tab');
    if (rawPg === 'trouble' || rawPg === 'sync') progressTab = rawPg;
  } else {
    route = 'openings';
    const rawOt = params.get('tab');
    if (rawView === 'repertoire' || rawOt === 'edit') openingTab = 'edit';
    else if (rawOt === 'mastery') openingTab = 'mastery';
    else openingTab = 'lessons';
  }

  return {
    route,
    openingId: params.get('opening') || '',
    openingTab,
    lessonId: params.get('lesson') || '',
    practiceTab,
    progressTab,
    nodeId: params.get('node') || undefined,
  };
}

function writeUrlState(next: UrlState): void {
  const params = new URLSearchParams();
  params.set('view', next.route);
  if (next.openingId) params.set('opening', next.openingId);
  if (next.route === 'openings') {
    if (next.openingId && next.openingTab !== 'lessons') params.set('tab', next.openingTab);
    if (next.lessonId) params.set('lesson', next.lessonId);
  } else if (next.route === 'practice') {
    if (next.practiceTab !== 'review') params.set('tab', next.practiceTab);
    if (next.nodeId) params.set('node', next.nodeId);
  } else if (next.route === 'progress') {
    if (next.progressTab !== 'overview') params.set('tab', next.progressTab);
  }
  const url = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState(null, '', url);
}

export const App: React.FC = () => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState<boolean>(false);

  const [urlState, setUrlState] = useState<UrlState>(() => readUrlState());
  const [theme, setTheme] = useState<AppTheme>(() => {
    const saved = window.localStorage.getItem('opening-folio-theme');
    if (
      saved === 'ivory' ||
      saved === 'rose' ||
      saved === 'dark' ||
      saved === 'midnight' ||
      saved === 'forest'
    ) {
      return saved;
    }
    return 'light';
  });
  const [boardPalette, setBoardPalette] = useState<BoardPalette>(() => {
    const saved = window.localStorage.getItem('opening-folio-board');
    if (
      saved === 'walnut' ||
      saved === 'slate' ||
      saved === 'tournament' ||
      saved === 'ocean' ||
      saved === 'mahogany'
    ) {
      return saved;
    }
    return 'baize';
  });
  const [pieceStyle, setPieceStyle] = useState<PieceStyle>(() => {
    const saved = window.localStorage.getItem('opening-folio-pieces');
    return saved === 'contrast' || saved === 'woodcut' ? saved : 'classic';
  });
  const [fontStyle, setFontStyle] = useState<FontStyle>(() => {
    const saved = window.localStorage.getItem('opening-folio-font');
    return saved === 'modern' ? 'modern' : 'editorial';
  });
  const [cornerStyle, setCornerStyle] = useState<CornerStyle>(() => {
    const saved = window.localStorage.getItem('opening-folio-corners');
    return saved === 'sharp' ? 'sharp' : 'rounded';
  });
  const [boardSize, setBoardSize] = useState<BoardSize>(() => {
    const saved = window.localStorage.getItem('opening-folio-board-size');
    return saved === 'compact' || saved === 'large' ? saved : 'standard';
  });
  const [layoutWidth, setLayoutWidth] = useState<LayoutWidth>(() => {
    const saved = window.localStorage.getItem('opening-folio-layout-width');
    return saved === 'focused' || saved === 'full' ? saved : 'wide';
  });
  const [showCoords, setShowCoords] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('opening-folio-coords');
    return saved !== 'off';
  });
  const [premovesEnabled, setPremovesEnabled] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('opening-folio-premoves');
    return saved !== 'off';
  });
  const [muted, setMuted] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('opening-folio-muted');
    return saved === 'true';
  });
  const [animationsEnabled, setAnimationsEnabled] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('opening-folio-animations');
    return saved !== 'off';
  });
  const [engineTier, setEngineTier] = useState<EngineTier>(() => {
    const saved = window.localStorage.getItem('opening-folio-engine-tier');
    return saved === 'full' ? 'full' : 'lite';
  });
  const [engineDepth, setEngineDepth] = useState<EngineDepthPreset>(() => {
    const saved = Number(window.localStorage.getItem('opening-folio-engine-depth'));
    return saved === 16 || saved === 20 ? saved : 12;
  });

  const [openings, setOpenings] = useState<OpeningSummary[]>([]);
  const [ledger, setLedger] = useState<LedgerOverview | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState<boolean>(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem('opening-folio-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.board = boardPalette;
    window.localStorage.setItem('opening-folio-board', boardPalette);
  }, [boardPalette]);

  useEffect(() => {
    document.documentElement.dataset.pieces = pieceStyle;
    window.localStorage.setItem('opening-folio-pieces', pieceStyle);
  }, [pieceStyle]);

  useEffect(() => {
    document.documentElement.dataset.font = fontStyle;
    window.localStorage.setItem('opening-folio-font', fontStyle);
  }, [fontStyle]);

  useEffect(() => {
    document.documentElement.dataset.corners = cornerStyle;
    window.localStorage.setItem('opening-folio-corners', cornerStyle);
  }, [cornerStyle]);

  useEffect(() => {
    document.documentElement.dataset.boardSize = boardSize;
    window.localStorage.setItem('opening-folio-board-size', boardSize);
  }, [boardSize]);

  useEffect(() => {
    document.documentElement.dataset.layoutWidth = layoutWidth;
    window.localStorage.setItem('opening-folio-layout-width', layoutWidth);
  }, [layoutWidth]);

  useEffect(() => {
    document.documentElement.dataset.coords = showCoords ? 'on' : 'off';
    window.localStorage.setItem('opening-folio-coords', showCoords ? 'on' : 'off');
  }, [showCoords]);

  useEffect(() => {
    document.documentElement.dataset.premoves = premovesEnabled ? 'on' : 'off';
    window.localStorage.setItem('opening-folio-premoves', premovesEnabled ? 'on' : 'off');
  }, [premovesEnabled]);

  useEffect(() => {
    document.documentElement.dataset.animations = animationsEnabled ? 'on' : 'off';
    window.localStorage.setItem('opening-folio-animations', animationsEnabled ? 'on' : 'off');
  }, [animationsEnabled]);

  useEffect(() => {
    boardAudio.setMuted(muted);
    window.localStorage.setItem('opening-folio-muted', String(muted));
  }, [muted]);

  useEffect(() => {
    stockfish.setConfig({ tier: engineTier, depth: engineDepth });
    window.localStorage.setItem('opening-folio-engine-tier', engineTier);
    window.localStorage.setItem('opening-folio-engine-depth', String(engineDepth));
  }, [engineTier, engineDepth]);

  useEffect(() => {
    const onPop = () => setUrlState(readUrlState());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let active = true;
    void api
      .me()
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshData = useCallback(async () => {
    if (!user) return;
    setLedgerLoading(true);
    setLedgerError(null);
    try {
      const [opRes, ledRes] = await Promise.all([api.listOpenings(), api.getLedger()]);
      setOpenings(opRes.openings);
      setLedger(ledRes);
    } catch (err) {
      setLedgerError(err instanceof Error ? err.message : 'Failed to load study data');
    } finally {
      setLedgerLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void refreshData();
    } else {
      setOpenings([]);
      setLedger(null);
    }
  }, [user, refreshData]);

  const updateUrl = (patch: Partial<UrlState>) => {
    setUrlState((prev) => {
      const next = { ...prev, ...patch };
      writeUrlState(next);
      return next;
    });
  };

  const navigateTo = (route: AppRoute) => {
    updateUrl({
      route,
      openingId: route === 'openings' ? '' : route === 'practice' ? urlState.openingId : '',
      openingTab: 'lessons',
      lessonId: '',
      nodeId: undefined,
    });
  };

  const handleStartPractice = (openingId: string, mode: TrainMode, nodeId?: string) => {
    if (mode === 'learn' && !nodeId) {
      updateUrl({
        route: 'openings',
        openingId,
        openingTab: 'lessons',
        lessonId: '',
        nodeId: undefined,
      });
      return;
    }
    updateUrl({
      route: 'practice',
      openingId,
      practiceTab: mode === 'weak' ? 'weak' : 'review',
      nodeId,
      lessonId: '',
    });
  };

  const handleLogout = async () => {
    await api.logout().catch(() => undefined);
    setUser(null);
  };

  const handleResetAppearance = () => {
    setTheme('light');
    setBoardPalette('baize');
    setPieceStyle('classic');
    setFontStyle('editorial');
    setCornerStyle('rounded');
    setBoardSize('standard');
    setLayoutWidth('wide');
    setShowCoords(true);
  };

  if (!authChecked) {
    return (
      <div className="app-shell" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <p style={{ color: 'var(--color-ink-muted)', fontSize: 'var(--text-sm)' }}>
          Opening your study…
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthLanding
        theme={theme}
        onToggleTheme={() =>
          setTheme((t) => (t === 'light' || t === 'ivory' || t === 'rose' ? 'dark' : 'light'))
        }
        onAuthenticated={(u) => {
          setUser(u);
          setUrlState(readUrlState());
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <TopBar
        user={user}
        route={urlState.route}
        dueCount={ledger?.totalDueNow ?? 0}
        theme={theme}
        boardPalette={boardPalette}
        pieceStyle={pieceStyle}
        fontStyle={fontStyle}
        cornerStyle={cornerStyle}
        boardSize={boardSize}
        layoutWidth={layoutWidth}
        showCoords={showCoords}
        premovesEnabled={premovesEnabled}
        muted={muted}
        animationsEnabled={animationsEnabled}
        engineTier={engineTier}
        engineDepth={engineDepth}
        onNavigate={navigateTo}
        onSetTheme={setTheme}
        onSetBoardPalette={setBoardPalette}
        onSetPieceStyle={setPieceStyle}
        onSetFontStyle={setFontStyle}
        onSetCornerStyle={setCornerStyle}
        onSetBoardSize={setBoardSize}
        onSetLayoutWidth={setLayoutWidth}
        onToggleCoords={() => setShowCoords((c) => !c)}
        onTogglePremoves={() => setPremovesEnabled((p) => !p)}
        onToggleMuted={() => setMuted((m) => !m)}
        onToggleAnimations={() => setAnimationsEnabled((a) => !a)}
        onSetEngineTier={setEngineTier}
        onSetEngineDepth={setEngineDepth}
        onResetAppearance={handleResetAppearance}
        onLogout={() => void handleLogout()}
      />

      <main className="main-content">
        {urlState.route === 'openings' && (
          <OpeningsHubView
            openings={openings}
            ledger={ledger}
            loading={ledgerLoading}
            error={ledgerError}
            selectedOpeningId={urlState.openingId}
            activeSubTab={urlState.openingTab}
            activeLessonId={urlState.lessonId}
            onSyncUrl={(openingId, subTab = 'lessons', lessonId = '') =>
              updateUrl({
                route: 'openings',
                openingId,
                openingTab: subTab,
                lessonId,
                nodeId: undefined,
              })
            }
            onStartPractice={handleStartPractice}
            onOpenProgress={() => navigateTo('progress')}
            onRefreshAll={refreshData}
          />
        )}

        {urlState.route === 'practice' && (
          <PracticeView
            openings={openings}
            activeTab={urlState.practiceTab}
            openingId={urlState.openingId}
            nodeId={urlState.nodeId}
            onSyncUrl={(practiceTab, openingId) =>
              updateUrl({
                route: 'practice',
                practiceTab,
                openingId,
                nodeId: undefined,
              })
            }
            onDataUpdated={() => void refreshData()}
            onOpenOpenings={(opId) =>
              updateUrl({
                route: 'openings',
                openingId: opId || '',
                openingTab: 'lessons',
                lessonId: '',
              })
            }
          />
        )}

        {urlState.route === 'analyze' && <GameAnalysisView />}

        {urlState.route === 'progress' && (
          <ProgressView
            ledger={ledger}
            loading={ledgerLoading && !ledger}
            error={ledgerError}
            activeTab={urlState.progressTab}
            onSyncTab={(progressTab) => updateUrl({ route: 'progress', progressTab })}
            onRefresh={() => void refreshData()}
            onStartPractice={handleStartPractice}
          />
        )}
      </main>
    </div>
  );
};

export default App;
