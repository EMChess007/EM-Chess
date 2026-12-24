/**
 * Capablanca C4 (command #79): the bot for Capablanca and Capablanca Random (10 x 8). Pure TypeScript, no React.
 *
 * Why it exists: Stockfish plays 8 x 8 only (Fairy-Stockfish is a later roadmap item, CHECKLIST 5: "Stockfish cannot be reused, a custom search is needed"), so
 * this is our own alpha-beta search over the capablanca engine's LEGAL moves (logic/capablanca, perft-proven against Fairy-Stockfish): a move it returns is always
 * one of `legalMoves(position)`.
 *
 * What it does:
 *   - negamax alpha-beta with iterative deepening; move ordering: the previous iteration's best root move, captures (most valuable victim, least valuable attacker),
 *     promotions, killer moves, then moves that give check (from depth 2 up), then the rest; a check extends the search by one ply;
 *   - quiescence search on captures and queen / chancellor / archbishop promotions (all evasions when in check), with stand-pat;
 *   - evaluation = material + simple piece-square terms (see PIECE_VALUES / squareBonus), from the side to move's view;
 *   - the game's end rules from result.ts: checkmate = MATE - ply (a quicker mate scores higher), stalemate, the 50-move rule (half-move clock >= 100) and repetition
 *     are draws (DRAW = 0; any position that repeats one in the game or the search path counts as a draw, the usual search simplification of threefold).
 *
 * Strength = CAPABLANCA_BOT_LEVELS (one row per ELO band of the app's bot personalities, bots.ts BOT_PERSONALITIES): a maximum depth, a NODE budget (CHECKLIST 9:
 * a bot's work budget is a COUNT, never a clock), score noise and a chance of a random move for the weak rows. Both come from the `rng` the caller passes (the
 * screen passes a SEEDED one), so a game is reproducible from its seed and a test never depends on Math.random.
 *
 * Never freezing the UI (CHECKLIST 20): the search is a generator that pauses every `step(nodes)` slice; `runCapablancaBotSearch` runs it one slice per timer
 * tick and stops it at a hard time cap, returning the best move found so far (the last finished iteration, or the better root move of the unfinished one).
 * Tests drive `step` directly and count nodes, never milliseconds.
 */
import {
  capablancaSearchBoard,
  kernelMoveFrom,
  kernelMoveIsCastle,
  kernelMoveIsEnPassant,
  kernelMovePromotion,
  kernelMoveTo,
  legalMoves,
  type CapablancaMove,
  type CapablancaPosition,
  type CapablancaSearchBoard,
} from './capablanca/engine';

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Constants (pinned as literals by capablancaBot.test.ts)
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * Material in centipawns by piece code (index = code 1..8: P N B R Q K A C; the king carries none). OUR OWN TUNING, not taken from a published table: the usual
 * chess values for P N B R Q, and the two compound pieces between the rook and the queen, the chancellor (rook + knight) a little above the archbishop (bishop +
 * knight), because it can mate alone on an open board and controls more squares on average; both below the queen. Change them only with the tests.
 */
export const PIECE_VALUES: readonly number[] = [0, 100, 300, 325, 500, 950, 0, 825, 875];

/** A mate is worth MATE - ply (the shorter the better); any score above MATE_THRESHOLD is a forced mate. */
export const MATE = 100000;
export const MATE_THRESHOLD = 99000;
/** Stalemate, the 50-move rule and repetition. A side that is ahead therefore avoids them; a side that is behind welcomes them. */
export const DRAW = 0;
/** Quiescence stops after this many capture plies (only a safety bound: the node budget is the real one). */
const MAX_QUIESCENCE_PLIES = 8;
/** Quiescence delta pruning margin (centipawns): a capture is skipped when even its victim plus this cannot reach alpha. */
export const DELTA_MARGIN = 200;
const INF = 1_000_000;

export interface CapablancaBotLevel {
  /** Maximum full-width depth in plies (iterative deepening stops there, at the node budget, or at a forced mate). */
  readonly depth: number;
  /** Positions the search may visit for one move (quiescence included). */
  readonly nodeBudget: number;
  /** Each root move's score gets up to this many centipawns of random noise before the choice: a weak bot misjudges close moves like a human. 0 = exact. */
  readonly noiseCp: number;
  /** The chance of playing a random legal move instead of searching (the beginner's blunder). */
  readonly randomMoveChance: number;
}

/** One row per ELO band of BOT_PERSONALITIES (400 .. 3000); a bot uses the last row whose minElo it reaches. */
export const CAPABLANCA_BOT_LEVELS: readonly { readonly minElo: number; readonly level: CapablancaBotLevel }[] = [
  { minElo: 0, level: { depth: 1, nodeBudget: 1500, noiseCp: 300, randomMoveChance: 0.25 } },
  { minElo: 600, level: { depth: 1, nodeBudget: 2500, noiseCp: 200, randomMoveChance: 0.15 } },
  { minElo: 800, level: { depth: 2, nodeBudget: 4000, noiseCp: 150, randomMoveChance: 0.1 } },
  { minElo: 1000, level: { depth: 2, nodeBudget: 6000, noiseCp: 100, randomMoveChance: 0.06 } },
  { minElo: 1200, level: { depth: 2, nodeBudget: 8000, noiseCp: 60, randomMoveChance: 0.03 } },
  { minElo: 1400, level: { depth: 3, nodeBudget: 10000, noiseCp: 40, randomMoveChance: 0.02 } },
  { minElo: 1600, level: { depth: 3, nodeBudget: 15000, noiseCp: 25, randomMoveChance: 0 } },
  { minElo: 1800, level: { depth: 3, nodeBudget: 20000, noiseCp: 15, randomMoveChance: 0 } },
  { minElo: 2000, level: { depth: 4, nodeBudget: 30000, noiseCp: 0, randomMoveChance: 0 } },
  { minElo: 2400, level: { depth: 4, nodeBudget: 45000, noiseCp: 0, randomMoveChance: 0 } },
  { minElo: 2600, level: { depth: 5, nodeBudget: 60000, noiseCp: 0, randomMoveChance: 0 } },
  { minElo: 2800, level: { depth: 6, nodeBudget: 80000, noiseCp: 0, randomMoveChance: 0 } },
];

export function capablancaBotLevel(elo: number): CapablancaBotLevel {
  let chosen = CAPABLANCA_BOT_LEVELS[0].level;
  for (const row of CAPABLANCA_BOT_LEVELS) if (elo >= row.minElo) chosen = row.level;
  return chosen;
}

/** A small seeded random source (mulberry32): the screen seeds one per game so a game's bot choices are reproducible; tests pass their own seed. */
export function capablancaBotRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

const FILES = 10;
const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;
const ARCHBISHOP = 7;
const CHANCELLOR = 8;
const BLACK_OFFSET = 8;
/** Non-pawn material (both sides, centipawns) at or below which the kings walk to the centre (endgame). */
const ENDGAME_MATERIAL = 2600;

/** Closeness to the board's centre, 0 (corner) .. 7 (the four centre squares e4 f4 e5 f5). */
function centrality(sq: number): number {
  const f = sq % FILES;
  const r = (sq - f) / FILES;
  return 8 - (Math.abs(f - 4.5) + Math.abs(r - 3.5));
}

/**
 * Piece-square bonus in centipawns for a WHITE piece of `type` on `sq` (Black mirrors the rank). Simple on purpose: leapers and compound pieces like the centre,
 * pawns like to advance (centre files more), rooks like the 7th rank, the king stays home in the middlegame and centralises in the endgame.
 */
export function squareBonus(type: number, sq: number, endgame: boolean): number {
  const f = sq % FILES;
  const r = (sq - f) / FILES;
  const c = centrality(sq);
  switch (type) {
    case PAWN:
      return (r - 1) * 6 + (f >= 3 && f <= 6 && r >= 2 ? 8 : 0);
    case KNIGHT:
      return c * 5 - 15;
    case BISHOP:
      return c * 3 - 8;
    case ROOK:
      return r === 6 ? 15 : 0;
    case QUEEN:
      return c;
    case ARCHBISHOP:
      return c * 3 - 8;
    case CHANCELLOR:
      return c * 2 - 5;
    case KING:
      return endgame ? c * 5 - 15 : -r * 15;
    default:
      return 0;
  }
}

function mirror(sq: number): number {
  const f = sq % FILES;
  const r = (sq - f) / FILES;
  return (7 - r) * FILES + f;
}

/**
 * Static evaluation from the side to move's point of view (centipawns). One pass over the board (command #79b): only the kings' bonus depends on the endgame
 * test, so their squares are kept and scored after the pass; the sum is the same as scoring every piece after a separate material pass.
 */
export function evaluateBoard(board: Int8Array, side: number): number {
  let nonPawn = 0;
  let white = 0;
  let whiteKing = -1;
  let blackKing = -1;
  for (let sq = 0; sq < 80; sq++) {
    const code = board[sq];
    if (code === 0) continue;
    if (code > BLACK_OFFSET) {
      const t = code - BLACK_OFFSET;
      if (t === KING) {
        blackKing = sq;
        continue;
      }
      if (t !== PAWN) nonPawn += PIECE_VALUES[t];
      white -= PIECE_VALUES[t] + squareBonus(t, mirror(sq), false);
    } else {
      if (code === KING) {
        whiteKing = sq;
        continue;
      }
      if (code !== PAWN) nonPawn += PIECE_VALUES[code];
      white += PIECE_VALUES[code] + squareBonus(code, sq, false);
    }
  }
  const endgame = nonPawn <= ENDGAME_MATERIAL;
  if (whiteKing >= 0) white += squareBonus(KING, whiteKing, endgame);
  if (blackKing >= 0) white -= squareBonus(KING, mirror(blackKing), endgame);
  return side === 0 ? white : -white;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Position hash (for repetition) - Zobrist keys from a fixed seed, 53 bits in one number
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

const ZOBRIST_LOW: number[] = [];
const ZOBRIST_HIGH: number[] = [];
{
  const rng = capablancaBotRng(0xc4b07);
  for (let i = 0; i < 17 * 80 + 1 + 4 * 11 + 81; i++) {
    ZOBRIST_LOW.push(Math.floor(rng() * 4294967296) >>> 0);
    ZOBRIST_HIGH.push(Math.floor(rng() * 2097152));
  }
}
const Z_SIDE = 17 * 80;
const Z_CASTLE = Z_SIDE + 1;
const Z_EP = Z_CASTLE + 4 * 11;

function positionHash(b: CapablancaSearchBoard): number {
  let low = 0;
  let high = 0;
  const board = b.board;
  for (let sq = 0; sq < 80; sq++) {
    const code = board[sq];
    if (code === 0) continue;
    low ^= ZOBRIST_LOW[code * 80 + sq];
    high ^= ZOBRIST_HIGH[code * 80 + sq];
  }
  if (b.side() === 1) {
    low ^= ZOBRIST_LOW[Z_SIDE];
    high ^= ZOBRIST_HIGH[Z_SIDE];
  }
  const castling = b.castling();
  for (let i = 0; i < 4; i++) {
    const k = Z_CASTLE + i * 11 + (castling[i] + 1);
    low ^= ZOBRIST_LOW[k];
    high ^= ZOBRIST_HIGH[k];
  }
  const ep = Z_EP + (b.epSquare() + 1);
  low ^= ZOBRIST_LOW[ep];
  high ^= ZOBRIST_HIGH[ep];
  return (low >>> 0) + high * 4294967296;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

const typeOfCode = (code: number): number => (code > BLACK_OFFSET ? code - BLACK_OFFSET : code);

/** The captured piece's type (0 = none). Castling never captures (its destination may hold the castling rook itself in Capablanca Random). */
function victimType(board: Int8Array, m: number): number {
  if (kernelMoveIsCastle(m)) return 0;
  if (kernelMoveIsEnPassant(m)) return PAWN;
  const code = board[kernelMoveTo(m)];
  return code === 0 ? 0 : typeOfCode(code);
}

/** Promotions the quiescence search follows (the strong ones; an under-promotion to R / B / N is searched only at full width). */
const isStrongPromotion = (p: number): boolean => p === QUEEN || p === CHANCELLOR || p === ARCHBISHOP;

interface SearchContext {
  readonly b: CapablancaSearchBoard;
  readonly budget: number;
  nodes: number;
  /** step() pauses the generator once nodes reaches this (unless `keepGoing` says the slice may run another `sliceNodes`). */
  sliceEnd: number;
  sliceNodes: number;
  /** The time-bounded slice (command #79b): asked every `sliceNodes` positions whether the slice may go on; null = pause at `sliceEnd`. */
  keepGoing: (() => boolean) | null;
  stopped: boolean;
  /** Hashes of the game's positions and of the current search path (the last one = the current position). */
  readonly path: number[];
  readonly killers: number[][];
}

/** Ordering key of a move: higher first. */
function orderKey(ctx: SearchContext, m: number, ply: number, checkProbe: boolean): number {
  const board = ctx.b.board;
  const victim = victimType(board, m);
  const promotion = kernelMovePromotion(m);
  if (victim !== 0) return 1_000_000 + PIECE_VALUES[victim] * 16 - PIECE_VALUES[typeOfCode(board[kernelMoveFrom(m)])] / 16 + PIECE_VALUES[promotion];
  if (promotion !== 0) return 900_000 + PIECE_VALUES[promotion];
  const killers = ctx.killers[ply];
  if (killers !== undefined && (killers[0] === m || killers[1] === m)) return 800_000;
  if (checkProbe) {
    const token = ctx.b.make(m);
    const check = ctx.b.inCheck();
    ctx.b.unmake(m, token);
    if (check) return 700_000;
  }
  return 0;
}

/** Ordering keys, reused by every orderMoves call (the sort below finishes before the next call; no allocation per node). */
let orderKeys = new Float64Array(256);

/**
 * Sorts `moves` IN PLACE, highest key first; equal keys keep their generation order (a stable insertion sort: the same order the previous stable
 * Array.prototype.sort gave, without an object and a closure per move - command #79b). Returns `moves`.
 */
function orderMoves(ctx: SearchContext, moves: number[], ply: number, checkProbe: boolean): number[] {
  const n = moves.length;
  if (orderKeys.length < n) orderKeys = new Float64Array(n * 2);
  const keys = orderKeys;
  for (let i = 0; i < n; i++) {
    const m = moves[i];
    const k = orderKey(ctx, m, ply, checkProbe);
    let j = i - 1;
    while (j >= 0 && keys[j] < k) {
      keys[j + 1] = keys[j];
      moves[j + 1] = moves[j];
      j--;
    }
    keys[j + 1] = k;
    moves[j + 1] = m;
  }
  return moves;
}

/**
 * Counts a node and stops the search at the budget. Returns true when the search must unwind. Inlined into the search instead of a `yield*` generator per node
 * (command #79b: one generator object fewer per position; Hermes on a phone has no JIT).
 */
function countNode(ctx: SearchContext): boolean {
  ctx.nodes++;
  if (ctx.nodes >= ctx.budget) ctx.stopped = true;
  return ctx.stopped;
}

/** Whether the search must pause now: the slice's node mark is reached and (time-bounded slice) the slice's time is used up. */
function slicePause(ctx: SearchContext): boolean {
  if (ctx.nodes < ctx.sliceEnd) return false;
  if (ctx.keepGoing !== null && ctx.keepGoing()) {
    ctx.sliceEnd = ctx.nodes + ctx.sliceNodes;
    return false;
  }
  return true;
}

function isRepetition(ctx: SearchContext, key: number): boolean {
  const reach = Math.min(ctx.b.halfmoveClock(), ctx.path.length - 1);
  for (let i = ctx.path.length - 2; i >= ctx.path.length - 1 - reach; i--) if (ctx.path[i] === key) return true;
  return false;
}

function* quiesce(ctx: SearchContext, alpha: number, beta: number, ply: number, qply: number): Generator<void, number, void> {
  if (countNode(ctx)) return 0;
  if (slicePause(ctx)) {
    yield;
    if (ctx.stopped) return 0;
  }
  const b = ctx.b;
  const moves = b.legal();
  const inCheck = b.inCheck();
  if (moves.length === 0) return inCheck ? -(MATE - ply) : DRAW;
  const stand = evaluateBoard(b.board, b.side());
  if (qply >= MAX_QUIESCENCE_PLIES) return stand;
  let best = -INF;
  let candidates: number[];
  if (inCheck) {
    candidates = orderMoves(ctx, moves, ply, false);
  } else {
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    best = stand;
    // Delta pruning: a capture that cannot lift the score to alpha even with a margin is skipped (promotions are always tried).
    const kept: number[] = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (isStrongPromotion(kernelMovePromotion(m))) {
        kept.push(m);
        continue;
      }
      const victim = victimType(b.board, m);
      if (victim !== 0 && stand + PIECE_VALUES[victim] + DELTA_MARGIN > alpha) kept.push(m);
    }
    candidates = orderMoves(ctx, kept, ply, false);
  }
  for (let i = 0; i < candidates.length; i++) {
    const m = candidates[i];
    const token = b.make(m);
    const score = -(yield* quiesce(ctx, -beta, -alpha, ply + 1, qply + 1));
    b.unmake(m, token);
    if (ctx.stopped) return 0;
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

function* negamax(ctx: SearchContext, depth: number, alpha: number, beta: number, ply: number): Generator<void, number, void> {
  if (countNode(ctx)) return 0;
  if (slicePause(ctx)) {
    yield;
    if (ctx.stopped) return 0;
  }
  const b = ctx.b;
  const moves = b.legal();
  const inCheck = b.inCheck();
  if (moves.length === 0) return inCheck ? -(MATE - ply) : DRAW;
  if (b.halfmoveClock() >= 100) return DRAW;
  const key = ctx.path[ctx.path.length - 1];
  if (isRepetition(ctx, key)) return DRAW;
  if (inCheck) depth += 1;
  if (depth <= 0) {
    ctx.nodes--; // the quiescence call counts this same node
    return yield* quiesce(ctx, alpha, beta, ply, 0);
  }
  let best = -INF;
  const ordered = orderMoves(ctx, moves, ply, depth >= 2);
  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const token = b.make(m);
    ctx.path.push(positionHash(b));
    const score = -(yield* negamax(ctx, depth - 1, -beta, -alpha, ply + 1));
    ctx.path.pop();
    b.unmake(m, token);
    if (ctx.stopped) return 0;
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) {
      if (victimType(b.board, m) === 0 && kernelMovePromotion(m) === 0) {
        const killers = (ctx.killers[ply] ??= [0, 0]);
        if (killers[0] !== m) {
          killers[1] = killers[0];
          killers[0] = m;
        }
      }
      break;
    }
  }
  return best;
}

export interface CapablancaBotResult {
  readonly move: CapablancaMove;
  /** The chosen move's search score (centipawns, side to move's view; > MATE_THRESHOLD = a forced mate). NaN for a random move. */
  readonly score: number;
  /** The deepest COMPLETED iteration (0 = none completed, or a random move). */
  readonly depth: number;
  readonly nodes: number;
}

export interface CapablancaBotSearch {
  /**
   * Searches at most about `nodes` more positions (a slice). With `keepGoing` (a time-bounded slice), the slice asks it every `nodes` positions and goes on while
   * it says true. Returns true once the search is finished (then `result()` is final). Where it pauses never changes the result: same seed, same position, same move.
   */
  step(nodes: number, keepGoing?: () => boolean): boolean;
  /** Ends the search now (the hard time cap): `result()` is then the best move so far. */
  stop(): void;
  readonly nodes: number;
  /** true when `stop()` ended the search (the time cap) before its own limits (node budget, maximum depth, forced mate) did (command #80: "reached no"). */
  readonly cutShort: boolean;
  /** The move: final once `step` returned true or after `stop`. null only when the side to move has no legal move. */
  result(): CapablancaBotResult | null;
}

interface RootEntry {
  move: number;
  score: number;
}

/**
 * Starts a search for the side to move of `history[history.length - 1]`. `history` = every position of the game from its start (repetitions are judged against
 * it). `rng` is used for the weak rows' random move and score noise only (a strong row uses it for nothing, so its move is a pure function of the position).
 */
export function startCapablancaBotSearch(
  history: readonly CapablancaPosition[],
  elo: number,
  rng: () => number,
  level: CapablancaBotLevel = capablancaBotLevel(elo),
): CapablancaBotSearch {
  if (history.length === 0) throw new Error('capablanca bot: the history needs at least the current position');
  const current = history[history.length - 1];
  const b = capablancaSearchBoard(current);
  const rootMoves = b.legal();
  const publicMoves = new Map<number, CapablancaMove>(rootMoves.map((m) => [m, b.toPublic(m)]));
  const ctx: SearchContext = {
    b,
    budget: level.nodeBudget,
    nodes: 0,
    sliceEnd: 0,
    sliceNodes: 1,
    keepGoing: null,
    stopped: false,
    path: history.map((pos) => positionHash(capablancaSearchBoard(pos))),
    killers: [],
  };

  let finished = rootMoves.length === 0;
  let cutShort = false;
  let chosen: CapablancaBotResult | null = null;
  let completed: RootEntry[] | null = null; // the last finished iteration, best first
  let completedDepth = 0;
  let partialBest: RootEntry | null = null; // the unfinished iteration's best fully searched root move, when it beats the previous best

  if (rootMoves.length === 1) {
    chosen = { move: publicMoves.get(rootMoves[0])!, score: 0, depth: 0, nodes: 0 };
    finished = true;
  } else if (rootMoves.length > 1 && level.randomMoveChance > 0 && rng() < level.randomMoveChance) {
    // A beginner's slip: any legal move, never an under-promotion to a rook / bishop / knight (a human plays the strong piece).
    const plain = rootMoves.filter((m) => {
      const p = kernelMovePromotion(m);
      return p === 0 || isStrongPromotion(p);
    });
    const m = plain[Math.floor(rng() * plain.length)];
    chosen = { move: publicMoves.get(m)!, score: Number.NaN, depth: 0, nodes: 0 };
    finished = true;
  }

  // A noisy row needs the exact score of every root move that the noise could still prefer, i.e. within noiseCp of the best so far: the window's floor is
  // alpha - noiseCp. A move below it fails low (an upper bound), and no noise can lift it above the best. The strong rows (noise 0) search a plain alpha window.
  function* iterate(): Generator<void, void, void> {
    let order = orderMoves(ctx, rootMoves.slice(), 0, true); // a copy: rootMoves[0] stays the first LEGAL move (the fallback in decide)
    for (let depth = 1; depth <= level.depth; depth++) {
      const iteration: RootEntry[] = [];
      let alpha = -INF;
      partialBest = null;
      for (const m of order) {
        const token = b.make(m);
        ctx.path.push(positionHash(b));
        const floor = alpha === -INF ? -INF : alpha - level.noiseCp;
        const score = -(yield* negamax(ctx, depth - 1, -INF, -floor, 1));
        ctx.path.pop();
        b.unmake(m, token);
        if (ctx.stopped) return;
        iteration.push({ move: m, score });
        if (score > alpha) {
          alpha = score;
          if (completed === null || iteration.length === 1 || score > completed[0].score) partialBest = { move: m, score };
        }
      }
      iteration.sort((x, y) => y.score - x.score);
      completed = iteration;
      completedDepth = depth;
      partialBest = null;
      order = iteration.map((e) => e.move);
      if (Math.abs(iteration[0].score) > MATE_THRESHOLD) return; // a forced mate (for or against): deeper search cannot change the verdict
    }
  }
  const generator = finished ? null : iterate();

  function decide(): CapablancaBotResult {
    let entries: RootEntry[] = completed ?? [];
    if (partialBest !== null && (completed === null || partialBest.score > completed[0].score)) entries = [partialBest, ...entries.filter((e) => e.move !== partialBest!.move)];
    if (entries.length === 0) entries = [{ move: rootMoves[0], score: 0 }]; // stopped before any root move finished: the first legal move
    let pick = entries[0];
    if (level.noiseCp > 0 && completed !== null && pick.score < MATE_THRESHOLD) {
      let bestNoisy = -INF;
      for (const e of entries) {
        const noisy = e.score + rng() * level.noiseCp;
        if (noisy > bestNoisy) {
          bestNoisy = noisy;
          pick = e;
        }
      }
    }
    return { move: publicMoves.get(pick.move)!, score: pick.score + 0 /* negamax can give -0 for a draw */, depth: completedDepth, nodes: ctx.nodes };
  }

  return {
    step(nodes: number, keepGoing?: () => boolean): boolean {
      if (finished) return true;
      ctx.sliceNodes = Math.max(1, nodes);
      ctx.sliceEnd = ctx.nodes + ctx.sliceNodes;
      ctx.keepGoing = keepGoing ?? null;
      const r = generator!.next();
      ctx.keepGoing = null;
      if (r.done || ctx.stopped) {
        finished = true;
        chosen = decide();
      }
      return finished;
    },
    stop(): void {
      if (finished) return;
      ctx.stopped = true;
      finished = true;
      cutShort = true;
      chosen = decide();
    },
    get nodes() {
      return ctx.nodes;
    },
    get cutShort() {
      return cutShort;
    },
    result(): CapablancaBotResult | null {
      return chosen;
    },
  };
}

/** The whole search at once (tests, and any caller that may block): the bot's move for the last position of `history`, or null when it has no legal move. */
export function chooseCapablancaBotMove(history: readonly CapablancaPosition[], elo: number, rng: () => number, level?: CapablancaBotLevel): CapablancaBotResult | null {
  const search = startCapablancaBotSearch(history, elo, rng, level);
  while (!search.step(1_000_000)) {
    /* one slice runs to the end */
  }
  return search.result();
}

/**
 * How the screen runs a search without freezing the UI: one TIME-bounded slice per scheduled tick, a hard cap on the elapsed time. Every input is injected (tests).
 *
 * Command #79b, measured on a phone (Diagnostics, build a298353): the old fixed 150-position slice ran ~1,000 positions a second. Two costs: the work per position
 * (Hermes has no JIT: fixed in the engine and the search, see the bench script) and the WAIT between slices: in React Native 0.88 (bridgeless) on Android,
 * `setTimeout(fn, 0)` goes C++ TimerManager -> JavaTimerRegistry::createTimer -> JavaTimerManager.createTimer and fires only from the Choreographer frame
 * callback (TimerFrameCallback.doFrame), i.e. at most one slice per frame (~16.7 ms at 60 Hz), however short the slice. `setImmediate` is no faster way out: in
 * bridgeless mode it is shimmed onto `queueMicrotask` (Libraries/Core/setUpTimers.js), and a microtask runs before the event loop takes a touch or draws a
 * frame, so it would freeze the UI exactly like one long loop. RN has no MessageChannel. So the slice keeps the frame-paced setTimeout(0) and fills the frame:
 * it runs until CAPABLANCA_BOT_SLICE_MS of work, looking at the clock every CAPABLANCA_BOT_SLICE_CHECK_NODES positions.
 */
export interface CapablancaBotRunOptions {
  /** The work time of one slice (one uninterrupted piece of work on the JS thread). */
  readonly sliceMs: number;
  /** Positions between two looks at the clock inside a slice (default CAPABLANCA_BOT_SLICE_CHECK_NODES). */
  readonly checkNodes?: number;
  /** The search stops at this elapsed time and answers with the best move so far (only a safety net: the node budget is the strength). */
  readonly hardCapMs: number;
  readonly now: () => number;
  /** Runs `fn` on a later tick (the app: setTimeout(fn, 0), which lets touches and frames in between). */
  readonly schedule: (fn: () => void) => void;
}

/** What one run cost, for the Diagnostics line: slices, the time spent inside them (busy) and from start to answer (wall); wall - busy = waiting for ticks. */
export interface CapablancaBotRunStats {
  readonly slices: number;
  readonly busyMs: number;
  readonly wallMs: number;
}

/**
 * The work time of one slice: inside a 60 Hz frame (16.7 ms), so a touch waits at most about this long (CHECKLIST 20), and the slice still ends before the next
 * frame callback, which runs the next one (a slice that misses it waits a whole extra frame). 12 ms of every 16.7 ms frame = ~70% of the JS thread for the bot.
 */
export const CAPABLANCA_BOT_SLICE_MS = 12;
/** Positions between two looks at the clock inside a slice: a few ms of work on a phone, well under a ms in the VM. */
export const CAPABLANCA_BOT_SLICE_CHECK_NODES = 8;
/** The longest any one bot move may think, whatever the clock allows (a safety net; the screen thinks for the clock's think time when it is shorter). */
export const CAPABLANCA_BOT_MAX_THINK_MS = 2500;

/**
 * Which limit ended a bot search (C6c, command #84: the Diagnostics line names it instead of only "reached yes / no"):
 *   'budget' = the node budget; 'depth' = the row's maximum depth; 'mate' = a forced mate (deeper search cannot change it); 'instant' = no search (one legal move,
 *   or a weak row's random move); 'clock' = the time cap, and that cap was the think time the CLOCK allowed (getBotThinkTimeMs, shorter than
 *   CAPABLANCA_BOT_MAX_THINK_MS); 'cap' = the time cap at CAPABLANCA_BOT_MAX_THINK_MS itself.
 * Proven cause of the phone's "depth 3, reached no, 430-660 ms" lines (command #80): the screen's time cap is min(think time, 2500 ms), and the think time of a
 * fast time control (bullet 300-1500 ms, a share of the remaining time) is far below 2500 ms - so it was the clock's think time that stopped those searches.
 */
export type CapablancaBotStopReason = 'budget' | 'depth' | 'mate' | 'instant' | 'clock' | 'cap';

export function capablancaBotStopReason(
  reply: { readonly budgetReached: boolean; readonly depth: number; readonly nodes: number },
  limits: { readonly nodeBudget: number; readonly maxDepth: number; readonly thinkMs: number },
): CapablancaBotStopReason {
  if (!reply.budgetReached) return limits.thinkMs >= CAPABLANCA_BOT_MAX_THINK_MS ? 'cap' : 'clock';
  if (reply.nodes >= limits.nodeBudget) return 'budget';
  if (reply.depth >= limits.maxDepth) return 'depth';
  if (reply.depth === 0) return 'instant';
  return 'mate';
}

/** What the sliced runner needs of a search: the Capablanca bot's own, and the multi-seat bot's (command #90). */
export interface SlicedSearch<Result> {
  step(nodes: number, keepGoing?: () => boolean): boolean;
  stop(): void;
  result(): Result | null;
}

/** Runs `search` in slices. `cancel()` (the screen unmounting, a new game) drops the answer: `onDone` is then never called. */
export function runCapablancaBotSearch<Result = CapablancaBotResult>(
  search: SlicedSearch<Result>,
  options: CapablancaBotRunOptions,
  onDone: (result: Result | null, stats: CapablancaBotRunStats) => void,
): () => void {
  const { now, sliceMs, hardCapMs } = options;
  const checkNodes = Math.max(1, options.checkNodes ?? CAPABLANCA_BOT_SLICE_CHECK_NODES);
  const start = now();
  let cancelled = false;
  let slices = 0;
  let busyMs = 0;
  let sliceStart = start;
  const keepGoing = (): boolean => {
    const t = now();
    return t - sliceStart < sliceMs && t - start < hardCapMs;
  };
  const slice = () => {
    if (cancelled) return;
    sliceStart = now();
    slices++;
    if (sliceStart - start >= hardCapMs) search.stop();
    const done = search.step(checkNodes, keepGoing);
    const end = now();
    busyMs += end - sliceStart;
    if (done) {
      onDone(search.result(), { slices, busyMs, wallMs: end - start });
      return;
    }
    options.schedule(slice);
  };
  options.schedule(slice);
  return () => {
    cancelled = true;
  };
}

/** For tests: whether `move` is one of the position's legal moves (by uci and kind). */
export function isCapablancaLegal(pos: CapablancaPosition, move: CapablancaMove): boolean {
  return legalMoves(pos).some((m) => m.uci === move.uci && m.kind === move.kind);
}
