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

/** Static evaluation from the side to move's point of view (centipawns). */
export function evaluateBoard(board: Int8Array, side: number): number {
  let nonPawn = 0;
  for (let sq = 0; sq < 80; sq++) {
    const code = board[sq];
    if (code === 0) continue;
    const t = code > BLACK_OFFSET ? code - BLACK_OFFSET : code;
    if (t !== PAWN && t !== KING) nonPawn += PIECE_VALUES[t];
  }
  const endgame = nonPawn <= ENDGAME_MATERIAL;
  let white = 0;
  for (let sq = 0; sq < 80; sq++) {
    const code = board[sq];
    if (code === 0) continue;
    if (code > BLACK_OFFSET) {
      const t = code - BLACK_OFFSET;
      white -= PIECE_VALUES[t] + squareBonus(t, mirror(sq), endgame);
    } else {
      white += PIECE_VALUES[code] + squareBonus(code, sq, endgame);
    }
  }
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
  /** step() pauses the generator once nodes reaches this. */
  sliceEnd: number;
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

function orderMoves(ctx: SearchContext, moves: number[], ply: number, checkProbe: boolean): number[] {
  const keyed = moves.map((m) => ({ m, k: orderKey(ctx, m, ply, checkProbe) }));
  keyed.sort((x, y) => y.k - x.k);
  return keyed.map((x) => x.m);
}

/** Counts a node; pauses when the slice is used up; stops at the budget. Returns false when the search must unwind. */
function* tick(ctx: SearchContext): Generator<void, boolean, void> {
  ctx.nodes++;
  if (ctx.nodes >= ctx.budget) ctx.stopped = true;
  if (ctx.stopped) return false;
  if (ctx.nodes >= ctx.sliceEnd) yield;
  return !ctx.stopped;
}

function isRepetition(ctx: SearchContext, key: number): boolean {
  const reach = Math.min(ctx.b.halfmoveClock(), ctx.path.length - 1);
  for (let i = ctx.path.length - 2; i >= ctx.path.length - 1 - reach; i--) if (ctx.path[i] === key) return true;
  return false;
}

function* quiesce(ctx: SearchContext, alpha: number, beta: number, ply: number, qply: number): Generator<void, number, void> {
  if (!(yield* tick(ctx))) return 0;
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
    candidates = orderMoves(
      ctx,
      moves.filter((m) => {
        if (isStrongPromotion(kernelMovePromotion(m))) return true;
        const victim = victimType(b.board, m);
        return victim !== 0 && stand + PIECE_VALUES[victim] + DELTA_MARGIN > alpha;
      }),
      ply,
      false,
    );
  }
  for (const m of candidates) {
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
  if (!(yield* tick(ctx))) return 0;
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
  for (const m of orderMoves(ctx, moves, ply, depth >= 2)) {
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
  /** Searches at most about `nodes` more positions (a slice). Returns true once the search is finished (then `result()` is final). */
  step(nodes: number): boolean;
  /** Ends the search now (the hard time cap): `result()` is then the best move so far. */
  stop(): void;
  readonly nodes: number;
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
  const ctx: SearchContext = { b, budget: level.nodeBudget, nodes: 0, sliceEnd: 0, stopped: false, path: history.map((pos) => positionHash(capablancaSearchBoard(pos))), killers: [] };

  let finished = rootMoves.length === 0;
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
    let order = orderMoves(ctx, rootMoves, 0, true);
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
    step(nodes: number): boolean {
      if (finished) return true;
      ctx.sliceEnd = ctx.nodes + Math.max(1, nodes);
      const r = generator!.next();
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
      chosen = decide();
    },
    get nodes() {
      return ctx.nodes;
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

/** How the screen runs a search without freezing the UI: one slice per scheduled tick, a hard cap on the elapsed time. Every input is injected (tests). */
export interface CapablancaBotRunOptions {
  /** Positions per slice (one slice = one uninterrupted piece of work on the JS thread). */
  readonly sliceNodes: number;
  /** The search stops at this elapsed time and answers with the best move so far. */
  readonly hardCapMs: number;
  readonly now: () => number;
  /** Runs `fn` on a later tick (the app: setTimeout(fn, 0), which lets touches and frames in between). */
  readonly schedule: (fn: () => void) => void;
}

/** The slice size the app uses: small enough that one slice stays well under a frame budget of work on a phone-class CPU (CHECKLIST 20; measured in the tests' node counts). */
export const CAPABLANCA_BOT_SLICE_NODES = 150;
/** The longest any one bot move may think, whatever the clock allows. */
export const CAPABLANCA_BOT_MAX_THINK_MS = 2500;

/** Runs `search` in slices. `cancel()` (the screen unmounting, a new game) drops the answer: `onDone` is then never called. */
export function runCapablancaBotSearch(search: CapablancaBotSearch, options: CapablancaBotRunOptions, onDone: (result: CapablancaBotResult | null) => void): () => void {
  const start = options.now();
  let cancelled = false;
  const slice = () => {
    if (cancelled) return;
    if (options.now() - start >= options.hardCapMs) search.stop();
    if (search.step(options.sliceNodes)) {
      onDone(search.result());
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
