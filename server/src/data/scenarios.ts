import { Chess } from 'chess.js';
import type { ChessSide, SurpriseScenario } from '../../../shared/src/types.js';

interface ScenarioDef {
  id: string;
  openingId: string;
  openingName: string;
  eco: string;
  side: ChessSide;
  title: string;
  category: 'Trap' | 'Off-Book Deviation' | 'Tactical Punishment' | 'Sharp Sideline';
  difficulty: 'Club' | 'Tournament' | 'Sharp';
  leadInSans: string[];
  prompt: string;
  expectedBestSan: string;
  acceptableSans?: string[];
  explanation: string;
  refutationNote: string;
}

function buildScenario(def: ScenarioDef): SurpriseScenario {
  const chess = new Chess();
  let lastFrom = '';
  let lastTo = '';
  let lastPromo = '';
  let lastSan = '';

  for (let i = 0; i < def.leadInSans.length; i++) {
    const move = chess.move(def.leadInSans[i]);
    if (!move) {
      throw new Error(`[Scenario ${def.id}] Illegal lead-in move "${def.leadInSans[i]}" at ply ${i + 1}`);
    }
    lastFrom = move.from;
    lastTo = move.to;
    lastPromo = move.promotion ?? '';
    lastSan = move.san;
  }

  const fen = chess.fen();
  const checkBest = new Chess(fen);
  const bestMove = checkBest.move(def.expectedBestSan);
  if (!bestMove) {
    throw new Error(`[Scenario ${def.id}] Illegal expected best move "${def.expectedBestSan}" at FEN ${fen}`);
  }
  const bestUci = `${bestMove.from}${bestMove.to}${bestMove.promotion ?? ''}`;

  const acceptableUcis: string[] = [bestUci];
  for (const altSan of def.acceptableSans ?? []) {
    const altCheck = new Chess(fen);
    const m = altCheck.move(altSan);
    if (!m) {
      throw new Error(`[Scenario ${def.id}] Illegal acceptable move "${altSan}" at FEN ${fen}`);
    }
    const u = `${m.from}${m.to}${m.promotion ?? ''}`;
    if (!acceptableUcis.includes(u)) acceptableUcis.push(u);
  }

  return {
    id: def.id,
    openingId: def.openingId,
    openingName: def.openingName,
    eco: def.eco,
    side: def.side,
    title: def.title,
    category: def.category,
    difficulty: def.difficulty,
    fen,
    lastOpponentMoveUci: `${lastFrom}${lastTo}${lastPromo}`,
    lastOpponentMoveSan: lastSan,
    leadInMovesSan: def.leadInSans,
    prompt: def.prompt,
    expectedBestUci: bestUci,
    expectedBestSan: bestMove.san,
    acceptableMovesUci: acceptableUcis,
    explanation: def.explanation,
    refutationNote: def.refutationNote,
  };
}

const RAW_SCENARIOS: ScenarioDef[] = [
  // === ITALIAN GAME (WHITE) ===
  {
    id: 'sc_italian_blackburne',
    openingId: 'cur_italian',
    openingName: 'Italian Game',
    eco: 'C50',
    side: 'white',
    title: 'Refuting the Blackburne Shilling Gambit',
    category: 'Trap',
    difficulty: 'Club',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4'],
    prompt: 'Black sidesteps theory with 3...Nd4?! baiting 4.Nxe5?? Qg5! How do you punish this sideline cleanly?',
    expectedBestSan: 'Nxd4',
    acceptableSans: ['c3', 'O-O'],
    explanation:
      '4.Nxd4! removes the trickster immediately; after 4...exd4 5.O-O or 5.c3 White enjoys a huge lead in development and a clean central edge.',
    refutationNote: 'Never take on e5 here — 4.Nxe5?? Qg5! forks g2 and e5, leading straight into mate on f3.',
  },
  {
    id: 'sc_italian_fried_liver',
    openingId: 'cur_italian',
    openingName: 'Italian Game',
    eco: 'C57',
    side: 'white',
    title: 'Punishing 5...Nxd5? in the Two Knights',
    category: 'Tactical Punishment',
    difficulty: 'Club',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5'],
    prompt: 'Black deviated from 5...Na5 with the tempting recapture 5...Nxd5?. Find the forcing tactical blow.',
    expectedBestSan: 'Nxf7',
    acceptableSans: ['d4'],
    explanation:
      '6.Nxf7! launches the Fried Liver Attack: after 6...Kxf7 7.Qf3+ Ke6 8.Nc3 White overwhelms the pinned d5-knight and stranded Black king.',
    refutationNote: '6.d4 is also strong (Lolli setup), but 6.Nxf7! puts Black immediately on a tightrope.',
  },
  {
    id: 'sc_italian_traxler',
    openingId: 'cur_italian',
    openingName: 'Italian Game',
    eco: 'C57',
    side: 'white',
    title: 'Defusing the Traxler Counterattack',
    category: 'Trap',
    difficulty: 'Tournament',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'Bc5'],
    prompt: 'Black ignores f7 and fires 4...Bc5!?, hoping for 5.Nxf7 Bxf2+! chaos. Find the coldest refutation.',
    expectedBestSan: 'Bxf7+',
    acceptableSans: ['d4'],
    explanation:
      '5.Bxf7+! grabs the pawn with check so Black has no time for ...Bxf2+, forcing 5...Ke7 6.Bb3 with an extra pawn and a displaced Black king.',
    refutationNote: '5.Nxf7?! walks directly into 5...Bxf2+! 6.Kxf2 Nxe4+ and a furious kingside assault.',
  },

  // === RUY LOPEZ (WHITE) ===
  {
    id: 'sc_ruy_noahs_ark',
    openingId: 'cur_ruy_lopez',
    openingName: 'Ruy Lopez',
    eco: 'C71',
    side: 'white',
    title: 'Sidestepping the Noah’s Ark Trap',
    category: 'Trap',
    difficulty: 'Club',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'd6', 'd4', 'b5', 'Bb3', 'Nxd4', 'Nxd4', 'exd4'],
    prompt: 'Black set the infamous Noah’s Ark Trap — 8.Qxd4?? loses the b3-bishop to 8...c5 9.Qd5 Be6 10.Qc6+ Bd7 11.Qd5 c4! What should White play instead?',
    expectedBestSan: 'Bd5',
    acceptableSans: ['c3', 'a4'],
    explanation:
      '8.Bd5! rescues the bishop with gain of tempo against the a8-rook before taking back on d4, completely dismantling Black’s trap.',
    refutationNote: '8.Qxd4?? c5 9.Qd5 Be6 10.Qc6+ Bd7 11.Qd5 c4 traps White’s bishop in broad daylight.',
  },
  {
    id: 'sc_ruy_tarrasch_trap',
    openingId: 'cur_ruy_lopez',
    openingName: 'Ruy Lopez',
    eco: 'C80',
    side: 'white',
    title: 'Breaking the Open Ruy Center',
    category: 'Sharp Sideline',
    difficulty: 'Tournament',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Nxe4'],
    prompt: 'Black greedily grabs e4 on move 5 instead of playing 5...Be7. Find White’s sharpest central reply.',
    expectedBestSan: 'd4',
    acceptableSans: ['Re1'],
    explanation:
      '6.d4! opens lines immediately while Black’s king sits on e8; after 6...b5 7.Bb3 d5 8.dxe5 White wins back the pawn with vibrant attacking play.',
    refutationNote: '6.Re1 is playable too, though 6.d4 immediately claims central space and tempo.',
  },
  {
    id: 'sc_ruy_schliemann_tactic',
    openingId: 'cur_ruy_lopez',
    openingName: 'Ruy Lopez',
    eco: 'C63',
    side: 'white',
    title: 'Punishing the Schliemann Center Thrust',
    category: 'Tactical Punishment',
    difficulty: 'Sharp',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'f5', 'Nc3', 'fxe4', 'Nxe4', 'd5'],
    prompt: 'Black overextends with 5...d5 in the Schliemann Gambit, attacking your e4-knight. Find the tactical counterblow!',
    expectedBestSan: 'Nxe5',
    acceptableSans: [],
    explanation:
      '6.Nxe5! exploits the pin on the c6-knight and threatens Qh5+; after 6...dxe4 7.Nxc6 Qd5 8.c4! White wins material with a crushing initiative.',
    refutationNote: 'Retreating passively with 6.Ng3? gives Black a dream center with ...e4 and ...Bd6.',
  },

  // === QUEEN'S GAMBIT (WHITE) ===
  {
    id: 'sc_qg_elephant_trap',
    openingId: 'cur_queens_gambit',
    openingName: "Queen's Gambit",
    eco: 'D51',
    side: 'white',
    title: 'Avoiding the Cambridge Springs / Elephant Trap',
    category: 'Trap',
    difficulty: 'Club',
    leadInSans: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Nbd7', 'cxd5', 'exd5'],
    prompt: 'Black played 4...Nbd7 setting the classic Elephant Trap! Grabbing the "free" d5-pawn with 6.Nxd5?? walks into 6...Nxd5! 7.Bxd8 Bb4+. What is the principled move?',
    expectedBestSan: 'e3',
    acceptableSans: ['Nf3', 'Qc2'],
    explanation:
      '6.e3! (or 6.Nf3) calmly develops and completes the Carlsbad structure without falling for the queen-winning ...Bb4+ pin.',
    refutationNote: '6.Nxd5?? Nxd5! 7.Bxd8 Bb4+ forces 8.Qd2 Bxd2+ 9.Kxd2 Kxd8 leaving White a piece down.',
  },
  {
    id: 'sc_qg_qga_b5',
    openingId: 'cur_queens_gambit',
    openingName: "Queen's Gambit",
    eco: 'D20',
    side: 'white',
    title: 'Demolishing the QGA Pawn Cling (3...b5?)',
    category: 'Off-Book Deviation',
    difficulty: 'Club',
    leadInSans: ['d4', 'd5', 'c4', 'dxc4', 'Nf3', 'b5'],
    prompt: 'Black tries to hold onto the gambit pawn with 3...b5?. Find the thematic queenside strike that shatters Black’s structure.',
    expectedBestSan: 'a4',
    acceptableSans: ['e3'],
    explanation:
      '4.a4! immediately undermines b5. If 4...a6? 5.axb5 wins the a-file pin, and after 4...c6 5.e3 e6 6.axb5 cxb5 7.b3! Black collapses.',
    refutationNote: 'Never let Black comfortably play ...Bb7 and ...a6 — strike with a4 immediately.',
  },
  {
    id: 'sc_qg_albin_lasker',
    openingId: 'cur_queens_gambit',
    openingName: "Queen's Gambit",
    eco: 'D08',
    side: 'white',
    title: 'Dodging the Lasker Underpromotion Trap',
    category: 'Trap',
    difficulty: 'Tournament',
    leadInSans: ['d4', 'd5', 'c4', 'e5', 'dxe5', 'd4'],
    prompt: 'Black plays the Albin Countergambit hoping for 4.e3?! Bb4+ 5.Bd2 dxe3! 6.Bxb4?? exf2+! with knight underpromotion. Find White’s cleanest antidote.',
    expectedBestSan: 'Nf3',
    acceptableSans: ['a3'],
    explanation:
      '4.Nf3! develops cleanly, hits the d4-pawn, and completely sidesteps the Lasker Trap while keeping a healthy extra pawn.',
    refutationNote: '4.e3?! hands Black huge tactical traps along the e1–a5 diagonal.',
  },

  // === PONZIANI OPENING (WHITE) ===
  {
    id: 'sc_ponziani_qa4_pin',
    openingId: 'cur_ponziani',
    openingName: 'Ponziani Opening',
    eco: 'C44',
    side: 'white',
    title: 'Exploiting the Ponziani Qa4 Pin Trap',
    category: 'Trap',
    difficulty: 'Club',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'd5', 'Qa4', 'Nf6'],
    prompt: 'Black develops naturally with 4...Nf6?, overlooking that the c6-knight is pinned to the king. Cash in immediately!',
    expectedBestSan: 'Nxe5',
    acceptableSans: ['Bb5'],
    explanation:
      '5.Nxe5! grabs the central pawn and threatens 6.Nxc6 winning material because the c6-knight cannot capture back.',
    refutationNote: 'Missing 5.Nxe5 lets Black play 5...Bd7 next move and break the pin cleanly.',
  },
  {
    id: 'sc_ponziani_jaenisch_d5',
    openingId: 'cur_ponziani',
    openingName: 'Ponziani Opening',
    eco: 'C44',
    side: 'white',
    title: 'Launching the d5 Wedge in the Jaenisch',
    category: 'Sharp Sideline',
    difficulty: 'Club',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'Nf6', 'd4', 'Nxe4'],
    prompt: 'Black accepts the e4-pawn in the Jaenisch Counterattack (4...Nxe4). Find the critical space-gaining thrust.',
    expectedBestSan: 'd5',
    acceptableSans: ['dxe5'],
    explanation:
      '5.d5! kicks the c6-knight off its post so White regains the e5-pawn with a huge central clamp and rapid development.',
    refutationNote: '5.dxe5 allows 5...Bc5! targeting f2 immediately with strong counterplay for Black.',
  },
  {
    id: 'sc_ponziani_bc5_punish',
    openingId: 'cur_ponziani',
    openingName: 'Ponziani Opening',
    eco: 'C44',
    side: 'white',
    title: 'Punishing 3...Bc5 in the Ponziani',
    category: 'Off-Book Deviation',
    difficulty: 'Club',
    leadInSans: ['e4', 'e5', 'Nf3', 'Nc6', 'c3', 'Bc5'],
    prompt: 'Black ignores your 3.c3 preparation and develops 3...Bc5?!. Claim the center with tempo right away.',
    expectedBestSan: 'd4',
    acceptableSans: ['b4'],
    explanation:
      '4.d4! hits the c5-bishop with tempo; after 4...exd4 5.cxd4 Bb4+ 6.Bd2 White controls the entire center effortlessly.',
    refutationNote: 'Don’t play passively with 4.Bc4? — strike with 4.d4! while the bishop sits exposed on c5.',
  },

  // === SICILIAN NAJDORF (BLACK) ===
  {
    id: 'sc_sicilian_early_qxd4',
    openingId: 'cur_sicilian_najdorf',
    openingName: 'Sicilian Defense (Najdorf)',
    eco: 'B21',
    side: 'black',
    title: 'Punishing an Early 4.Qxd4 Deviation',
    category: 'Off-Book Deviation',
    difficulty: 'Club',
    leadInSans: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Qxd4'],
    prompt: 'White deviates from 4.Nxd4 and recaptures with the queen early (4.Qxd4?!). Seize the tempo immediately.',
    expectedBestSan: 'Nc6',
    acceptableSans: ['a6'],
    explanation:
      '4...Nc6! develops with immediate gain of tempo on White’s queen, forcing 5.Bb5 Bd7 with easy equality and active piece play.',
    refutationNote: 'Always punish premature queen recaptures in the Sicilian with ...Nc6 before ...Nf6.',
  },
  {
    id: 'sc_sicilian_bc4_trap',
    openingId: 'cur_sicilian_najdorf',
    openingName: 'Sicilian Defense (Najdorf)',
    eco: 'B50',
    side: 'black',
    title: 'Blunting an Early 3.Bc4 Anti-Sicilian',
    category: 'Off-Book Deviation',
    difficulty: 'Club',
    leadInSans: ['e4', 'c5', 'Nf3', 'd6', 'Bc4'],
    prompt: 'White plays an off-book Italian-style 3.Bc4?! instead of 3.d4. What is Black’s most principled response?',
    expectedBestSan: 'Nf6',
    acceptableSans: ['e6', 'Nc6'],
    explanation:
      '3...Nf6! (or 3...e6!) immediately attacks e4 or builds a rock wall on e6–d5, turning White’s c4-bishop into a passive target.',
    refutationNote: 'White’s bishop bites on granite once Black establishes pawns on d6/e6 and attacks e4.',
  },
  {
    id: 'sc_sicilian_adams_h5',
    openingId: 'cur_sicilian_najdorf',
    openingName: 'Sicilian Defense (Najdorf)',
    eco: 'B90',
    side: 'black',
    title: 'Halting the Adams Attack Storm',
    category: 'Sharp Sideline',
    difficulty: 'Sharp',
    leadInSans: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'h3', 'e5', 'Nde2'],
    prompt: 'White retreats 7.Nde2 intending g2–g4–g5 and Bg2. Find Black’s modern prophylactic counterpunch.',
    expectedBestSan: 'h5',
    acceptableSans: ['Be7', 'Be6'],
    explanation:
      '7...h5! stops g2–g4 dead in its tracks, keeping the kingside under Black’s control before developing ...Be7 and ...Be6.',
    refutationNote: 'Letting White play g4 unchallenged gives White a free kingside clamp.',
  },

  // === CARO-KANN DEFENSE (BLACK) ===
  {
    id: 'sc_caro_smothered_trap',
    openingId: 'cur_caro_kann',
    openingName: 'Caro-Kann Defense',
    eco: 'B15',
    side: 'black',
    title: 'Escaping the Caro-Kann Smothered Mate Trap',
    category: 'Trap',
    difficulty: 'Club',
    leadInSans: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nd7', 'Qe2'],
    prompt: 'White sets the sneaky 5.Qe2 trap! Careless development with 5...Ngf6?? allows 6.Nd6# smothered mate! Find the safe move.',
    expectedBestSan: 'e6',
    acceptableSans: ['Ndf6', 'Qc7'],
    explanation:
      '5...e6! (or 5...Ndf6!) immediately gives the king an escape square or challenges the e4-knight, shutting down Nd6# forever.',
    refutationNote: '5...Ngf6?? walks straight into 6.Nd6# — one of the shortest opening checkmates in tournament chess!',
  },
  {
    id: 'sc_caro_tal_h4',
    openingId: 'cur_caro_kann',
    openingName: 'Caro-Kann Defense',
    eco: 'B12',
    side: 'black',
    title: 'Surviving the Tal Attack (4.h4)',
    category: 'Trap',
    difficulty: 'Club',
    leadInSans: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'h4'],
    prompt: 'White lunges with 4.h4!, threatening 5.g4 winning your f5-bishop! Play Black’s most reliable defense.',
    expectedBestSan: 'h5',
    acceptableSans: ['h6'],
    explanation:
      '4...h5! halts g2–g4 permanently and gives Black permanent light-square control on g4 and f5.',
    refutationNote: 'Playing 4...e6?? loses the bishop on the spot to 5.g4 Be4 6.f3 Bg6 7.h5!',
  },
  {
    id: 'sc_caro_fantasy',
    openingId: 'cur_caro_kann',
    openingName: 'Caro-Kann Defense',
    eco: 'B12',
    side: 'black',
    title: 'Counterpunching the Fantasy Variation (3.f3)',
    category: 'Sharp Sideline',
    difficulty: 'Tournament',
    leadInSans: ['e4', 'c6', 'd4', 'd5', 'f3'],
    prompt: 'White springs the aggressive Fantasy Variation (3.f3), reinforcing e4 at the cost of the e1–h4 diagonal. How should Black react?',
    expectedBestSan: 'dxe4',
    acceptableSans: ['e6', 'g6'],
    explanation:
      '3...dxe4! 4.fxe4 e5! strikes directly at the weakened e1–h4 diagonal (4...e5 5.Nf3 Bg4 or 5.dxe5?? Qh4+!).',
    refutationNote: '3...e6 is solid too, while 3...dxe4 4.fxe4 e5! immediately punishes White’s dark-square weaknesses.',
  },

  // === KING'S INDIAN DEFENSE (BLACK) ===
  {
    id: 'sc_kid_early_e5_trap',
    openingId: 'cur_kings_indian',
    openingName: "King's Indian Defense",
    eco: 'E61',
    side: 'black',
    title: 'Countering Premature 5.e5?! in the KID',
    category: 'Off-Book Deviation',
    difficulty: 'Club',
    leadInSans: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'e5'],
    prompt: 'White impulsively lunges with 5.e5?! before developing a single kingside piece. Find Black’s crisp central counter.',
    expectedBestSan: 'dxe5',
    acceptableSans: ['Nfd7'],
    explanation:
      '5...dxe5! 6.dxe5 Qxd1+ 7.Kxd1 Ng4! immediately attacks f2 and e5, exposing White’s overextended pawn and uncastled king.',
    refutationNote: 'Exchanging queens first leaves White’s e5-pawn critically vulnerable to ...Ng4 and ...Nc6.',
  },
  {
    id: 'sc_kid_four_pawns_strike',
    openingId: 'cur_kings_indian',
    openingName: "King's Indian Defense",
    eco: 'E76',
    side: 'black',
    title: 'Undermining the Four Pawns Attack',
    category: 'Sharp Sideline',
    difficulty: 'Tournament',
    leadInSans: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'f4', 'O-O', 'Nf3'],
    prompt: 'White built a massive four-pawn center (c4–d4–e4–f4). Strike back immediately before White consolidates!',
    expectedBestSan: 'c5',
    acceptableSans: ['Na6'],
    explanation:
      '6...c5! immediately attacks d4, daring White to push 7.d5 e6! which opens lines against White’s uncastled king.',
    refutationNote: 'Passive play like 6...Nbd7? allows White to lock everything down comfortably with Be2 and O-O.',
  },
  {
    id: 'sc_kid_averbakh_counter',
    openingId: 'cur_kings_indian',
    openingName: "King's Indian Defense",
    eco: 'E73',
    side: 'black',
    title: 'Reacting to the Averbakh 6.Bg5 Pin',
    category: 'Sharp Sideline',
    difficulty: 'Tournament',
    leadInSans: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6', 'Be2', 'O-O', 'Bg5'],
    prompt: 'White plays 6.Bg5 specifically to stop your thematic ...e5 push. Pivot smoothly to Black’s best counterattack.',
    expectedBestSan: 'c5',
    acceptableSans: ['h6', 'Na6'],
    explanation:
      '6...c5! takes advantage of White’s bishop leaving the queenside and hits d4 immediately while preparing ...e6 or ...Qa5.',
    refutationNote: '6...h6 7.Be3 c5 also transposes, whereas 6...c5 immediately asks the sharpest question.',
  },
];

export const CURATED_SCENARIOS: SurpriseScenario[] = RAW_SCENARIOS.map(buildScenario);
