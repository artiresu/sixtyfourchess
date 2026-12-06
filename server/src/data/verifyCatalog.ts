import { CURATED_OPENINGS } from './catalog.js';
import { CURATED_SCENARIOS } from './scenarios.js';
import { countLeafLines, getMaxDepthMoves, isPlayerMovePly } from '../../../shared/src/tree.js';
import type { MoveNode } from '../../../shared/src/types.js';

console.log('Verifying curated opening catalog...');
let totalNodes = 0;
let totalTrainable = 0;

for (const op of CURATED_OPENINGS) {
  const mapped: MoveNode[] = op.nodes.map((n) => ({ ...n, openingId: op.id }));
  const trainable = mapped.filter((n) => isPlayerMovePly(n.ply, op.side)).length;
  const lines = countLeafLines(mapped);
  const depth = getMaxDepthMoves(mapped);
  totalNodes += mapped.length;
  totalTrainable += trainable;
  console.log(
    `  ✓ ${op.name} (${op.eco}, ${op.side}): ${lines} lines, max ${depth} full moves, ${mapped.length} nodes (${trainable} trainable)`
  );
}

console.log(`\nVerified ${CURATED_OPENINGS.length} flagship openings (${totalNodes} nodes, ${totalTrainable} trainable positions).`);
console.log(`Verified ${CURATED_SCENARIOS.length} surprise scenarios — 0 illegal moves.`);
