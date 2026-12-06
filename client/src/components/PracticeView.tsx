import React from 'react';
import { TrainerView, type TrainMode } from './TrainerView';
import { ScenariosView } from './ScenariosView';
import type { OpeningSummary } from '../../../shared/src/types.js';

export type PracticeTab = 'review' | 'weak' | 'scenarios';

interface PracticeViewProps {
  openings: OpeningSummary[];
  activeTab: PracticeTab;
  openingId: string;
  nodeId?: string;
  onSyncUrl: (tab: PracticeTab, openingId: string) => void;
  onDataUpdated: () => void;
  onOpenOpenings: (openingId?: string) => void;
}

export const PracticeView: React.FC<PracticeViewProps> = ({
  openings,
  activeTab,
  openingId,
  nodeId,
  onSyncUrl,
  onDataUpdated,
  onOpenOpenings,
}) => {
  const trainerMode: TrainMode = activeTab === 'weak' ? 'weak' : 'review';

  return (
    <div className="container">
      <div className="page-header">
        <div>
          <h1 className="page-header__title">Practice</h1>
          <p className="page-header__sub">
            {activeTab === 'scenarios'
              ? 'Opening traps and off-book deviations graded live by Stockfish 18.'
              : activeTab === 'weak'
                ? 'Focused recall drills on your lowest-stability positions.'
                : 'Daily spaced-repetition review across your studied repertoire.'}
          </p>
        </div>

        <div className="segmented" role="tablist" aria-label="Practice mode">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'review'}
            className={`segmented__btn ${activeTab === 'review' ? 'segmented__btn--active' : ''}`}
            onClick={() => onSyncUrl('review', openingId)}
          >
            Daily review
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'weak'}
            className={`segmented__btn ${activeTab === 'weak' ? 'segmented__btn--active' : ''}`}
            onClick={() => onSyncUrl('weak', openingId)}
          >
            Weak spots
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'scenarios'}
            className={`segmented__btn ${activeTab === 'scenarios' ? 'segmented__btn--active' : ''}`}
            onClick={() => onSyncUrl('scenarios', openingId)}
          >
            Scenarios
          </button>
        </div>
      </div>

      {activeTab === 'scenarios' ? (
        <ScenariosView openings={openings} initialOpeningId={openingId} embedded />
      ) : (
        <TrainerView
          openings={openings}
          initialOpeningId={openingId}
          initialMode={trainerMode}
          initialNodeId={nodeId}
          embedded
          onSyncChange={(nextOpId, nextMode) => {
            onSyncUrl(nextMode === 'weak' ? 'weak' : 'review', nextOpId);
          }}
          onDataUpdated={onDataUpdated}
          onOpenLearn={onOpenOpenings}
        />
      )}
    </div>
  );
};
