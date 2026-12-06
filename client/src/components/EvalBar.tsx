import React from 'react';
import { formatEvalLabel } from '../lib/stockfish';

interface EvalBarProps {
  evalWhiteCp: number;
  mateWhite: number | null;
  orientation: 'white' | 'black';
  visible: boolean;
  analyzing?: boolean;
}

/**
 * Tournament evaluation bar. Uses GPU transform: scaleY() for zero layout animation.
 */
export const EvalBar: React.FC<EvalBarProps> = ({
  evalWhiteCp,
  mateWhite,
  orientation,
  visible,
  analyzing = false,
}) => {
  // Convert centipawns to White's visual proportion [0.05..0.95] via logistic curve
  let whiteRatio = 0.5;
  if (visible) {
    if (mateWhite !== null) {
      whiteRatio = mateWhite > 0 ? 0.97 : 0.03;
    } else {
      const clamped = Math.max(-900, Math.min(900, evalWhiteCp));
      whiteRatio = 1 / (1 + Math.exp(-clamped / 240));
      whiteRatio = Math.max(0.05, Math.min(0.95, whiteRatio));
    }
  }

  const label = visible ? formatEvalLabel(evalWhiteCp, mateWhite) : '—';
  const whiteAdvantage = visible && (mateWhite !== null ? mateWhite > 0 : evalWhiteCp >= 0);

  // When viewing from White's perspective, White's fill grows from bottom.
  // When flipped to Black, Black is at bottom so White's fill sits at top.
  const bottomRatio = orientation === 'white' ? whiteRatio : 1 - whiteRatio;
  const bottomIsWhite = orientation === 'white';

  return (
    <div
      className={`eval-bar ${visible ? 'eval-bar--active' : 'eval-bar--hidden'}`}
      aria-label={visible ? `Engine evaluation ${label}` : 'Engine evaluation hidden during move'}
      title={visible ? `Stockfish evaluation: ${label}` : 'Hidden until you play your move'}
    >
      <div
        className={`eval-bar__track ${bottomIsWhite ? 'eval-bar__track--black-bg' : 'eval-bar__track--white-bg'}`}
      >
        <div
          className={`eval-bar__fill ${bottomIsWhite ? 'eval-bar__fill--white' : 'eval-bar__fill--black'}`}
          style={{ transform: `scaleY(${bottomRatio})` }}
        />
        <div className="eval-bar__midline" />
      </div>
      <span
        className={`eval-bar__label mono ${
          whiteAdvantage ? 'eval-bar__label--white' : 'eval-bar__label--black'
        }`}
      >
        {analyzing && visible ? '...' : label}
      </span>
    </div>
  );
};
