import React, { useMemo, useRef } from 'react';
import type { AnalyzedMove } from '../lib/gameReview';

interface EvalGraphProps {
  moves: AnalyzedMove[];
  currentPly: number; // 0 = start, 1..N = after move N
  onSelectPly: (ply: number) => void;
}

const CHART_W = 520;
const CHART_H = 112;
const PAD_X = 6;
const PAD_Y = 8;

export const EvalGraph: React.FC<EvalGraphProps> = ({ moves, currentPly, onSelectPly }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const totalSlots = Math.max(1, moves.length);
  const innerW = CHART_W - PAD_X * 2;
  const innerH = CHART_H - PAD_Y * 2;
  const midY = PAD_Y + innerH / 2;

  const points = useMemo(() => {
    const out: Array<{ ply: number; x: number; y: number; analyzed: boolean; cls?: AnalyzedMove['classification'] }> = [
      { ply: 0, x: PAD_X, y: midY, analyzed: true },
    ];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (!m.analyzed) break;
      const x = PAD_X + ((i + 1) / totalSlots) * innerW;
      // White advantage (winAfterWhite=100) at top, Black advantage (0) at bottom
      const y = PAD_Y + ((100 - m.winAfterWhite) / 100) * innerH;
      out.push({ ply: m.ply, x, y, analyzed: true, cls: m.classification });
    }
    return out;
  }, [moves, totalSlots, innerW, innerH, midY]);

  const { linePath, whiteFillPath } = useMemo(() => {
    if (points.length < 2) {
      return { linePath: '', whiteFillPath: '' };
    }
    const line = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const last = points[points.length - 1];
    const first = points[0];
    // Area from bottom up to the curve represents White's share (like Chess.com advantage chart)
    const bottomY = CHART_H - PAD_Y;
    const area = `${line} L ${last.x.toFixed(1)} ${bottomY.toFixed(1)} L ${first.x.toFixed(1)} ${bottomY.toFixed(1)} Z`;
    return { linePath: line, whiteFillPath: area };
  }, [points]);

  const activeX = PAD_X + (Math.min(currentPly, totalSlots) / totalSlots) * innerW;
  const activePoint = points.find((p) => p.ply === currentPly) ?? null;

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || moves.length === 0) return;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ply = Math.round(relX * moves.length);
    onSelectPly(Math.max(0, Math.min(moves.length, ply)));
  };

  return (
    <div className="eval-graph-card">
      <div className="eval-graph-card__head">
        <span className="eval-graph-card__title">Advantage graph</span>
        <span className="eval-graph-card__hint">Click anywhere to jump to a move</span>
      </div>
      <svg
        ref={svgRef}
        className="eval-graph"
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Game evaluation advantage graph across all moves"
        onPointerDown={(e) => {
          if (e.button === 0) handlePointer(e);
        }}
      >
        {/* Black advantage background */}
        <rect
          x={PAD_X}
          y={PAD_Y}
          width={innerW}
          height={innerH}
          rx={4}
          className="eval-graph__bg"
        />

        {/* White advantage fill under the curve */}
        {whiteFillPath && <path d={whiteFillPath} className="eval-graph__white-fill" />}

        {/* 0.0 Equal midline */}
        <line
          x1={PAD_X}
          y1={midY}
          x2={CHART_W - PAD_X}
          y2={midY}
          className="eval-graph__midline"
        />

        {/* Curve stroke */}
        {linePath && <path d={linePath} className="eval-graph__line" />}

        {/* Key moment markers (Blunders, Mistakes, Misses, Brilliants) */}
        {points.map((p) => {
          if (p.ply === 0 || !p.cls) return null;
          if (p.cls !== 'blunder' && p.cls !== 'mistake' && p.cls !== 'miss' && p.cls !== 'brilliant') {
            return null;
          }
          return (
            <circle
              key={p.ply}
              cx={p.x}
              cy={p.y}
              r={3.2}
              className={`eval-graph__dot eval-graph__dot--${p.cls}`}
            />
          );
        })}

        {/* Current ply cursor */}
        <line
          x1={activeX}
          y1={PAD_Y}
          x2={activeX}
          y2={CHART_H - PAD_Y}
          className="eval-graph__cursor"
        />
        {activePoint && (
          <circle cx={activePoint.x} cy={activePoint.y} r={4.5} className="eval-graph__active-dot" />
        )}
      </svg>
    </div>
  );
};
