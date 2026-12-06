import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ChevronLeft,
  Copy,
  Cpu,
  Download,
  FlipVertical2,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { ChessBoard, type BoardArrow } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { api } from '../lib/api';
import { boardAudio } from '../lib/sound';
import { formatEvalLabel, stockfish, type EngineAnalysis } from '../lib/stockfish';
import { buildChildrenMap, buildNodeMap, getPathFromRoot } from '../../../shared/src/tree.js';
import type { ChessSide, MoveNode, OpeningSummary } from '../../../shared/src/types.js';
import type { TrainMode } from './TrainerView';

interface RepertoireViewProps {
  openings: OpeningSummary[];
  embeddedOpeningId?: string;
  standalonePanel?: 'create' | 'import';
  onCloseStandalone?: (createdOpeningId?: string) => void;
  onEmbeddedDeleted?: () => void;
  onEmbeddedCloned?: (newOpeningId: string) => void;
  onRefreshAll: () => Promise<void>;
  onStartTraining: (openingId: string, mode: TrainMode) => void;
}

const START_FEN = new Chess().fen();

const SAMPLE_LICHESS_PGN = `[Event "Vienna Gambit Study"]
[ECO "C29"]

1. e4 e5 2. Nc3 Nf6 {Black attacks e4 immediately.} 3. f4! {The Vienna Gambit challenges the center at once.} 3... d5 {Black's principled central counter.} (3... exf4? 4. e5 {Knocks the knight back to g8 with a massive space lead!} 4... Ng8 5. Nf3 d6 6. d4) 4. fxe5 Nxe4 5. Nf3 Be7 (5... Nc6 6. Bb5 {Pins the knight and prepares Qe2.}) 6. d4 O-O 7. Bd3 f5 8. exf6 Nxf6 9. O-O *`;

export const RepertoireView: React.FC<RepertoireViewProps> = ({
  openings,
  embeddedOpeningId,
  standalonePanel,
  onCloseStandalone,
  onEmbeddedDeleted,
  onEmbeddedCloned,
  onRefreshAll,
  onStartTraining,
}) => {
  const [selectedId, setSelectedId] = useState<string>(embeddedOpeningId ?? openings[0]?.id ?? '');
  const [sideFilter, setSideFilter] = useState<'all' | ChessSide>('all');
  const [panelMode, setPanelMode] = useState<'browse' | 'create' | 'import'>(standalonePanel ?? 'browse');

  // Active opening tree state
  const [activeOpening, setActiveOpening] = useState<OpeningSummary | null>(null);
  const [nodes, setNodes] = useState<MoveNode[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [treeLoading, setTreeLoading] = useState<boolean>(false);
  const [flipped, setFlipped] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'correct' | 'error' | 'info'; text: string } | null>(null);

  // Node annotation editing state
  const [editVarName, setEditVarName] = useState<string>('');
  const [editComment, setEditComment] = useState<string>('');
  const [editNag, setEditNag] = useState<string>('');
  const [editIsTrap, setEditIsTrap] = useState<boolean>(false);

  // Live Stockfish toggle inside editor
  const [showEngine, setShowEngine] = useState<boolean>(false);
  const [engineData, setEngineData] = useState<EngineAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(false);

  // Create custom opening form
  const [newName, setNewName] = useState('');
  const [newEco, setNewEco] = useState('');
  const [newSide, setNewSide] = useState<ChessSide>('white');
  const [newFamily, setNewFamily] = useState('Custom Repertoire');
  const [newDesc, setNewDesc] = useState('');

  // Import PGN form
  const [pgnName, setPgnName] = useState('');
  const [pgnSide, setPgnSide] = useState<ChessSide>('white');
  const [pgnText, setPgnText] = useState('');
  const [busy, setBusy] = useState(false);

  // Sync embedded opening or standalone mode
  useEffect(() => {
    if (embeddedOpeningId) {
      setSelectedId(embeddedOpeningId);
      setPanelMode('browse');
      return;
    }
    if (standalonePanel) {
      setPanelMode(standalonePanel);
      return;
    }
    if (!selectedId && openings.length > 0) {
      setSelectedId(openings[0].id);
    } else if (selectedId && !openings.some((o) => o.id === selectedId) && openings.length > 0) {
      setSelectedId(openings[0].id);
    }
  }, [openings, selectedId, embeddedOpeningId, standalonePanel]);

  const loadTree = useCallback(async (openingId: string) => {
    if (!openingId) return;
    setTreeLoading(true);
    setStatusMsg(null);
    try {
      const res = await api.getOpeningTree(openingId);
      setActiveOpening(res.opening);
      setNodes(res.nodes);
      setSelectedNodeId(res.nodes[0]?.id ?? null);
      setFlipped(false);
    } catch (err) {
      setStatusMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to load opening tree',
      });
    } finally {
      setTreeLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId && panelMode === 'browse') {
      void loadTree(selectedId);
    }
  }, [selectedId, panelMode, loadTree]);

  const nodeMap = useMemo(() => buildNodeMap(nodes), [nodes]);
  const childrenMap = useMemo(() => buildChildrenMap(nodes), [nodes]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null),
    [nodeMap, selectedNodeId]
  );

  const currentPath = useMemo(
    () => (selectedNodeId ? getPathFromRoot(selectedNodeId, nodeMap) : []),
    [selectedNodeId, nodeMap]
  );

  const currentFen = selectedNode?.fenAfter ?? START_FEN;
  const isEditable = Boolean(activeOpening && !activeOpening.isCurated);

  // Sync editor inputs when selected node changes
  useEffect(() => {
    setEditVarName(selectedNode?.variationName ?? '');
    setEditComment(selectedNode?.comment ?? '');
    setEditNag(selectedNode?.nag ?? '');
    setEditIsTrap(Boolean(selectedNode?.isTrap));
  }, [selectedNode]);

  // Stockfish live analysis in editor when toggled on
  useEffect(() => {
    if (!showEngine) {
      setEngineData(null);
      return;
    }
    let cancelled = false;
    setAnalyzing(true);
    void stockfish.analyzePosition(currentFen, { multiPv: 3 }).then((res) => {
      if (!cancelled) {
        setEngineData(res);
        setAnalyzing(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [showEngine, currentFen]);

  // Flatten move tree in readable DFS order for the tree browser
  const flattenedTree = useMemo(() => {
    const rows: Array<{ node: MoveNode; indent: number }> = [];
    function dfs(parentId: string | null, indent: number): void {
      const kids = childrenMap.get(parentId) ?? [];
      const branching = kids.length > 1;
      for (let i = 0; i < kids.length; i++) {
        const child = kids[i];
        const nextIndent = branching && i > 0 ? Math.min(indent + 1, 4) : indent;
        rows.push({ node: child, indent: nextIndent });
        dfs(child.id, nextIndent);
      }
    }
    dfs(null, 0);
    return rows;
  }, [childrenMap]);

  const handleBoardMove = async (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n') => {
    if (!activeOpening) return;
    const uci = `${from}${to}${promotion ?? ''}`;

    // If move already exists as a child of selectedNodeId, simply navigate into it (even on curated openings!)
    const kids = childrenMap.get(selectedNodeId) ?? [];
    const existingChild = kids.find((k) => k.uci === uci);
    if (existingChild) {
      boardAudio.playMove(false);
      setSelectedNodeId(existingChild.id);
      return;
    }

    if (!isEditable) {
      setStatusMsg({
        tone: 'info',
        text: 'Curated starter openings are read-only. Click "Clone to customize" to add your own branches.',
      });
      return;
    }

    try {
      const res = await api.addMoveNode(activeOpening.id, {
        parentId: selectedNodeId,
        sanOrUci: uci,
      });
      boardAudio.playMove(false);
      setNodes(res.nodes);
      setSelectedNodeId(res.node.id);
      setStatusMsg({ tone: 'correct', text: `Added ${res.node.san} to repertoire.` });
      await onRefreshAll();
    } catch (err) {
      setStatusMsg({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to add move',
      });
    }
  };

  const handleSaveNodeMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOpening || !selectedNode || !isEditable) return;
    setBusy(true);
    try {
      const res = await api.updateMoveNode(activeOpening.id, selectedNode.id, {
        variationName: editVarName.trim() || null,
        comment: editComment.trim(),
        nag: editNag.trim() || null,
        isTrap: editIsTrap,
      });
      setNodes(res.nodes);
      setStatusMsg({ tone: 'correct', text: `Saved notes for ${selectedNode.san}.` });
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteNode = async () => {
    if (!activeOpening || !selectedNode || !isEditable) return;
    const parentToSelect = selectedNode.parentId;
    try {
      const res = await api.deleteMoveNode(activeOpening.id, selectedNode.id);
      setNodes(res.nodes);
      setSelectedNodeId(parentToSelect);
      setStatusMsg({ tone: 'info', text: `Removed ${selectedNode.san} and its subtree.` });
      await onRefreshAll();
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  const handleClone = async () => {
    if (!activeOpening) return;
    setBusy(true);
    try {
      const res = await api.cloneOpening(activeOpening.id);
      await onRefreshAll();
      setSelectedId(res.opening.id);
      onEmbeddedCloned?.(res.opening.id);
      setStatusMsg({
        tone: 'correct',
        text: `Cloned "${res.opening.name}". Play moves directly on the board to add your own lines.`,
      });
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Clone failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportPgn = async () => {
    if (!activeOpening) return;
    try {
      const { pgn, filename } = await api.exportPgn(activeOpening.id);
      const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg({ tone: 'correct', text: `Exported ${filename}.` });
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Export failed' });
    }
  };

  const handleDeleteOpening = async () => {
    if (!activeOpening || !isEditable) return;
    if (!window.confirm(`Delete "${activeOpening.name}" and all its moves permanently?`)) return;
    try {
      await api.deleteOpening(activeOpening.id);
      await onRefreshAll();
      setSelectedId('');
      onEmbeddedDeleted?.();
      setStatusMsg({ tone: 'info', text: `Deleted "${activeOpening.name}".` });
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Delete failed' });
    }
  };

  const handleResetProgress = async () => {
    if (!activeOpening) return;
    if (!window.confirm(`Reset all spaced-repetition progress for "${activeOpening.name}"?`)) return;
    try {
      await api.resetOpeningProgress(activeOpening.id);
      await onRefreshAll();
      setStatusMsg({ tone: 'info', text: `Reset SRS schedule for "${activeOpening.name}".` });
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Reset failed' });
    }
  };

  const handleCreateOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.createOpening({
        name: newName,
        eco: newEco || 'A00',
        side: newSide,
        family: newFamily,
        description: newDesc || 'Personal repertoire study',
      });
      await onRefreshAll();
      setSelectedId(res.opening.id);
      setPanelMode('browse');
      setNewName('');
      setNewEco('');
      setNewDesc('');
      if (onCloseStandalone) {
        onCloseStandalone(res.opening.id);
        return;
      }
      setStatusMsg({
        tone: 'correct',
        text: `Created "${res.opening.name}". Play moves on the board to build your move tree.`,
      });
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to create' });
    } finally {
      setBusy(false);
    }
  };

  const handleImportPgn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.importPgn({
        name: pgnName.trim() || undefined,
        side: pgnSide,
        pgn: pgnText,
      });
      await onRefreshAll();
      setSelectedId(res.opening.id);
      setPanelMode('browse');
      setPgnName('');
      setPgnText('');
      if (onCloseStandalone) {
        onCloseStandalone(res.opening.id);
        return;
      }
      setStatusMsg({
        tone: 'correct',
        text: `Imported "${res.opening.name}" (${res.importedCount} moves with variations & comments).`,
      });
    } catch (err) {
      setStatusMsg({ tone: 'error', text: err instanceof Error ? err.message : 'PGN import failed' });
    } finally {
      setBusy(false);
    }
  };

  const filteredOpenings = useMemo(
    () => openings.filter((o) => sideFilter === 'all' || o.side === sideFilter),
    [openings, sideFilter]
  );

  const orientation = useMemo<'white' | 'black'>(() => {
    const base = activeOpening?.side ?? 'white';
    return flipped ? (base === 'white' ? 'black' : 'white') : base;
  }, [activeOpening?.side, flipped]);

  const arrows = useMemo<BoardArrow[]>(() => {
    const list: BoardArrow[] = [];
    // Show repertoire continuations from current position as helpful study arrows
    const nextMoves = childrenMap.get(selectedNodeId) ?? [];
    if (nextMoves[0]) {
      list.push({
        from: nextMoves[0].uci.slice(0, 2),
        to: nextMoves[0].uci.slice(2, 4),
        kind: 'best',
      });
    }
    if (showEngine && engineData?.bestMoveUci) {
      const u = engineData.bestMoveUci;
      if (!nextMoves[0] || nextMoves[0].uci !== u) {
        list.push({ from: u.slice(0, 2), to: u.slice(2, 4), kind: 'hint' });
      }
    }
    return list;
  }, [childrenMap, selectedNodeId, showEngine, engineData]);

  const isEmbedded = Boolean(embeddedOpeningId);
  const isStandaloneForm = Boolean(standalonePanel);

  return (
    <div className={isEmbedded ? '' : 'container'}>
      {!isEmbedded && !isStandaloneForm && (
        <div className="page-header">
          <div>
            <h1 className="page-header__title">Repertoire &amp; PGN studio</h1>
            <p className="page-header__sub">
              Explore starter openings, import Lichess PGN studies, or build custom move trees directly on the board.
            </p>
          </div>

          <div className="toolbar-row">
            <button
              type="button"
              className={`btn ${panelMode === 'create' ? 'btn--primary' : ''}`}
              onClick={() => {
                setPanelMode(panelMode === 'create' ? 'browse' : 'create');
                setStatusMsg(null);
              }}
            >
              <Plus size={15} aria-hidden="true" />
              <span>New opening</span>
            </button>
            <button
              type="button"
              className={`btn ${panelMode === 'import' ? 'btn--primary' : 'btn--walnut'}`}
              onClick={() => {
                setPanelMode(panelMode === 'import' ? 'browse' : 'import');
                setStatusMsg(null);
              }}
            >
              <Upload size={15} aria-hidden="true" />
              <span>Import PGN</span>
            </button>
          </div>
        </div>
      )}

      {isStandaloneForm && (
        <div className="page-header">
          <div>
            <button
              type="button"
              className="btn btn--sm"
              style={{ marginBottom: 8 }}
              onClick={() => onCloseStandalone?.()}
            >
              <ChevronLeft size={14} aria-hidden="true" />
              <span>Back to openings</span>
            </button>
            <h1 className="page-header__title">
              {panelMode === 'create' ? 'Create custom opening' : 'Import PGN study'}
            </h1>
          </div>
        </div>
      )}

      {statusMsg && (
        <div
          className={`alert-banner ${
            statusMsg.tone === 'error'
              ? 'alert-banner--error'
              : statusMsg.tone === 'correct'
                ? 'alert-banner--correct'
                : 'alert-banner--info'
          }`}
          style={{ marginBottom: 18 }}
          role="status"
        >
          {statusMsg.text}
        </div>
      )}

      <div className={isEmbedded || isStandaloneForm ? '' : 'repertoire-grid'}>
        {/* Left Rail: Openings List (only shown in standalone full studio mode) */}
        {!isEmbedded && !isStandaloneForm && (
          <aside className="opening-list-panel" aria-label="Repertoire openings">
            <div className="opening-list-panel__head">
              <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                Openings ({filteredOpenings.length})
              </span>
              <div className="segmented">
                {(['all', 'white', 'black'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`segmented__btn ${sideFilter === s ? 'segmented__btn--active' : ''}`}
                    style={{ minHeight: 26, padding: '0 8px', fontSize: 'var(--text-xs)' }}
                    onClick={() => setSideFilter(s)}
                  >
                    {s === 'all' ? 'All' : s === 'white' ? 'W' : 'B'}
                  </button>
                ))}
              </div>
            </div>

            {filteredOpenings.map((op) => (
              <button
                key={op.id}
                type="button"
                className={`opening-item ${
                  panelMode === 'browse' && op.id === selectedId ? 'opening-item--active' : ''
                }`}
                onClick={() => {
                  setPanelMode('browse');
                  setSelectedId(op.id);
                }}
              >
                <div className="opening-item__top">
                  <span className="opening-item__name">{op.name}</span>
                  <span className="tag mono">{op.eco}</span>
                </div>
                <div className="opening-item__sub">
                  {op.side === 'white' ? 'White' : 'Black'} ({op.lineCount} lines, {op.trainableNodes} drills)
                  {!op.isCurated ? ' (Personal)' : ''}
                </div>
              </button>
            ))}
          </aside>
        )}

        {/* Right Pane: Create / Import / Interactive Tree Editor */}
        {panelMode === 'create' ? (
          <section className="study-panel">
            <div className="study-section">
              <h2 className="study-section__title">Create personal opening</h2>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                Start an empty repertoire book and play moves straight onto the board to record mainlines and sidelines.
              </p>

              <form className="auth-form" onSubmit={handleCreateOpening}>
                <label className="field">
                  <span className="field__label">Opening name</span>
                  <input
                    className="input"
                    required
                    minLength={2}
                    placeholder="e.g. Vienna Gambit for White"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>

                <div className="toolbar-row">
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">Play as</span>
                    <select
                      className="select"
                      value={newSide}
                      onChange={(e) => setNewSide(e.target.value as ChessSide)}
                    >
                      <option value="white">White</option>
                      <option value="black">Black</option>
                    </select>
                  </label>

                  <label className="field" style={{ width: 130 }}>
                    <span className="field__label">ECO code</span>
                    <input
                      className="input mono"
                      placeholder="C29"
                      value={newEco}
                      onChange={(e) => setNewEco(e.target.value)}
                    />
                  </label>

                  <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">Family</span>
                    <input
                      className="input"
                      value={newFamily}
                      onChange={(e) => setNewFamily(e.target.value)}
                    />
                  </label>
                </div>

                <label className="field">
                  <span className="field__label">Overview notes</span>
                  <textarea
                    className="textarea"
                    placeholder="Key strategic themes and plans..."
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                  />
                </label>

                <div className="toolbar-row">
                  <button type="submit" className="btn btn--primary" disabled={busy}>
                    {busy ? 'Creating...' : 'Create and open board'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => (onCloseStandalone ? onCloseStandalone() : setPanelMode('browse'))}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </section>
        ) : panelMode === 'import' ? (
          <section className="study-panel">
            <div className="study-section">
              <div className="study-section__head">
                <h2 className="study-section__title">Import PGN or Lichess study</h2>
                <button
                  type="button"
                  className="btn btn--sm btn--walnut"
                  onClick={() => {
                    setPgnName('Vienna Gambit (Imported)');
                    setPgnSide('white');
                    setPgnText(SAMPLE_LICHESS_PGN);
                  }}
                >
                  Load sample PGN
                </button>
              </div>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                Supports nested variations in parentheses, brace comments, and move annotations (!, ?, !?, ?!).
              </p>

              <form className="auth-form" onSubmit={handleImportPgn}>
                <div className="toolbar-row">
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">Opening name (optional — auto-detected from PGN)</span>
                    <input
                      className="input"
                      placeholder="Leave blank to detect from PGN headers or moves"
                      value={pgnName}
                      onChange={(e) => setPgnName(e.target.value)}
                    />
                  </label>
                  <label className="field" style={{ width: 160 }}>
                    <span className="field__label">Your side</span>
                    <select
                      className="select"
                      value={pgnSide}
                      onChange={(e) => setPgnSide(e.target.value as ChessSide)}
                    >
                      <option value="white">White</option>
                      <option value="black">Black</option>
                    </select>
                  </label>
                </div>

                <label className="field">
                  <span className="field__label">PGN text</span>
                  <textarea
                    className="textarea mono"
                    style={{ minHeight: 190 }}
                    required
                    placeholder="1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 (3... Nf6 4. Ng5 d5) 4. c3..."
                    value={pgnText}
                    onChange={(e) => setPgnText(e.target.value)}
                  />
                </label>

                <div className="toolbar-row">
                  <button type="submit" className="btn btn--primary" disabled={busy}>
                    <Upload size={15} aria-hidden="true" />
                    <span>{busy ? 'Parsing & saving...' : 'Import repertoire'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => (onCloseStandalone ? onCloseStandalone() : setPanelMode('browse'))}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </section>
        ) : treeLoading ? (
          <div className="skeleton" style={{ height: 520 }} />
        ) : activeOpening ? (
          <div className={isEmbedded ? 'workbench' : 'workbench workbench--nested'}>
            <div className="board-column">
              <div className="board-stage">
                <EvalBar
                  evalWhiteCp={engineData?.evalWhiteCp ?? 0}
                  mateWhite={engineData?.mateWhite ?? null}
                  orientation={orientation}
                  visible={showEngine && Boolean(engineData)}
                  analyzing={analyzing}
                />
                <ChessBoard
                  fen={currentFen}
                  orientation={orientation}
                  interactive={true}
                  allowedColor="both"
                  arrows={arrows}
                  lastMoveUci={selectedNode?.uci ?? null}
                  onMove={handleBoardMove}
                  ariaLabel={`${activeOpening.name} repertoire board`}
                />
              </div>

              <div className="board-toolbar">
                <div className="meta-row">
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => setSelectedNodeId(null)}
                    disabled={!selectedNodeId}
                  >
                    Start
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => setSelectedNodeId(selectedNode?.parentId ?? null)}
                    disabled={!selectedNodeId}
                    aria-label="Step back to parent move"
                  >
                    <ChevronLeft size={15} aria-hidden="true" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => setFlipped((f) => !f)}
                  >
                    <FlipVertical2 size={14} aria-hidden="true" />
                    <span>Flip</span>
                  </button>
                  <button
                    type="button"
                    className={`btn btn--sm ${showEngine ? 'icon-btn--active' : ''}`}
                    onClick={() => setShowEngine((s) => !s)}
                  >
                    <Cpu size={14} aria-hidden="true" />
                    <span>{showEngine ? 'Engine on' : 'Stockfish'}</span>
                  </button>
                </div>

                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                  {isEditable
                    ? 'Play moves on board to add branches'
                    : 'Play book moves to step through lines'}
                </span>
              </div>

              {showEngine && engineData && (
                <div className="study-panel">
                  <div className="study-section">
                    <div className="study-section__head">
                      <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                        {engineData.engineLabel} (depth {engineData.depth})
                      </span>
                      <span className="mono" style={{ fontSize: 'var(--text-xs)', color: 'var(--color-accent)' }}>
                        {formatEvalLabel(engineData.evalWhiteCp, engineData.mateWhite)}
                      </span>
                    </div>
                    <div className="engine-lines">
                      {engineData.lines.map((line) => (
                        <div key={line.multipv} className="engine-line">
                          <span className="engine-line__score mono">
                            {formatEvalLabel(line.evalWhiteCp, line.mateWhite)}
                          </span>
                          <span className="engine-line__pv mono">{line.pvSan.join(' ')}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <aside className="study-panel">
              <div className="study-section">
                <div className="study-section__head">
                  <h2 className="study-section__title">{activeOpening.name}</h2>
                  <span className="tag mono">{activeOpening.eco}</span>
                </div>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-2)' }}>
                  {activeOpening.description}
                </p>

                <div className="toolbar-row">
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    onClick={() => onStartTraining(activeOpening.id, 'learn')}
                  >
                    <Play size={14} aria-hidden="true" />
                    <span>Learn</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => onStartTraining(activeOpening.id, 'review')}
                  >
                    <span>Review</span>
                  </button>
                  {activeOpening.isCurated && (
                    <button
                      type="button"
                      className="btn btn--sm btn--walnut"
                      onClick={() => void handleClone()}
                      disabled={busy}
                    >
                      <Copy size={14} aria-hidden="true" />
                      <span>Clone to customize</span>
                    </button>
                  )}
                  <button type="button" className="btn btn--sm" onClick={() => void handleExportPgn()}>
                    <Download size={14} aria-hidden="true" />
                    <span>PGN</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => void handleResetProgress()}
                    title="Reset SRS progress for this opening"
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    <span>Reset SRS</span>
                  </button>
                  {isEditable && (
                    <button
                      type="button"
                      className="btn btn--sm btn--danger"
                      onClick={() => void handleDeleteOpening()}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Current Line Breadcrumb */}
              <div className="study-section">
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)', fontWeight: 600 }}>
                  Active line ({currentPath.length} plies)
                </span>
                <div className="move-strip">
                  {currentPath.length === 0 ? (
                    <span style={{ color: 'var(--color-ink-muted)' }}>Starting position</span>
                  ) : (
                    currentPath.map((n) => {
                      const num = Math.ceil(n.ply / 2);
                      return (
                        <button
                          key={n.id}
                          type="button"
                          className={`move-pill ${n.id === selectedNodeId ? 'move-pill--current' : ''}`}
                          onClick={() => setSelectedNodeId(n.id)}
                        >
                          {n.ply % 2 === 1 ? `${num}.${n.san}` : n.san}
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Move Tree Browser */}
                <div className="tree-browser" aria-label="Opening move tree">
                  {flattenedTree.length === 0 ? (
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-muted)' }}>
                      No moves recorded yet. Drag or click a piece on the board to add your first move.
                    </p>
                  ) : (
                    flattenedTree.map(({ node, indent }) => {
                      const num = Math.ceil(node.ply / 2);
                      const moveLabel = node.ply % 2 === 1 ? `${num}.${node.san}` : `${num}...${node.san}`;
                      return (
                        <button
                          key={node.id}
                          type="button"
                          className={`tree-row ${node.id === selectedNodeId ? 'tree-row--selected' : ''}`}
                          style={{ paddingLeft: 10 + indent * 16 }}
                          onClick={() => setSelectedNodeId(node.id)}
                        >
                          <span className="mono">
                            {moveLabel}
                            {node.nag ?? ''}
                          </span>
                          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-ink-muted)' }}>
                            {node.variationName || ''}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Selected Move Rationale & Editor */}
              {selectedNode && (
                <div className="study-section">
                  {isEditable ? (
                    <form className="auth-form" onSubmit={handleSaveNodeMeta}>
                      <div className="study-section__head">
                        <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                          Edit move <span className="mono">{selectedNode.san}</span>
                        </span>
                        <button
                          type="button"
                          className="btn btn--sm btn--danger"
                          onClick={() => void handleDeleteNode()}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          <span>Delete branch</span>
                        </button>
                      </div>

                      <div className="toolbar-row">
                        <label className="field" style={{ flex: 1 }}>
                          <span className="field__label">Variation label</span>
                          <input
                            className="input"
                            placeholder="e.g. Evans Gambit"
                            value={editVarName}
                            onChange={(e) => setEditVarName(e.target.value)}
                          />
                        </label>
                        <label className="field" style={{ width: 96 }}>
                          <span className="field__label">Symbol</span>
                          <select
                            className="select mono"
                            value={editNag}
                            onChange={(e) => setEditNag(e.target.value)}
                          >
                            <option value="">None</option>
                            <option value="!">!</option>
                            <option value="!!">!!</option>
                            <option value="!?">!?</option>
                            <option value="?!">?!</option>
                            <option value="?">?</option>
                          </select>
                        </label>
                      </div>

                      <label className="field">
                        <span className="field__label">Strategic rationale</span>
                        <textarea
                          className="textarea"
                          style={{ minHeight: 74 }}
                          placeholder="Explain why this move is strong or what trap it sets..."
                          value={editComment}
                          onChange={(e) => setEditComment(e.target.value)}
                        />
                      </label>

                      <label className="switch-row">
                        <span>Mark as sharp trap position</span>
                        <input
                          type="checkbox"
                          className="toggle-checkbox"
                          checked={editIsTrap}
                          onChange={(e) => setEditIsTrap(e.target.checked)}
                        />
                      </label>

                      <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
                        <Save size={14} aria-hidden="true" />
                        <span>Save note</span>
                      </button>
                    </form>
                  ) : (
                    <>
                      <div className="study-section__head">
                        <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                          Move {Math.ceil(selectedNode.ply / 2)}:{' '}
                          <span className="mono">
                            {selectedNode.san}
                            {selectedNode.nag ?? ''}
                          </span>
                        </span>
                        {selectedNode.variationName && (
                          <span className="tag">{selectedNode.variationName}</span>
                        )}
                      </div>
                      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-ink-2)' }}>
                        {selectedNode.comment || 'Standard theoretical continuation.'}
                      </p>
                    </>
                  )}
                </div>
              )}
            </aside>
          </div>
        ) : null}
      </div>
    </div>
  );
};
