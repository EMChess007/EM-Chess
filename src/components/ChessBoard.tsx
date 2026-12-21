import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Pressable } from './AppPressable';
import { Text } from './AppText';
import { ChessEngine } from '../logic/ChessEngine';
import { getLegalDuckPlacementSquares } from '../logic/duckChess';
import { getGiveawayMoves } from '../logic/giveaway';
import { getGiveawayCapturingSquares } from '../logic/giveawayHints';
import { isTouchInside, subscribeToScreenTouches } from '../logic/screenTouches';
import { PROMOTION_LABELS, type PromotionPiece, getPromotionChoices, isPromotionMove } from '../logic/promotion';
import {
  activeJumpSquare,
  canCastFreeze,
  canCastJump,
  checkIsWaivedByFreeze,
  frozenSquaresFor,
  getFreezeZoneSquares,
  type SpellChessState,
} from '../logic/spellChess';
import { useActiveBoardTheme, useActivePieceTheme } from '../logic/themeHooks';
import type { ExplodedPiece, Move, PieceColor, Piece as PieceModel, SpellCast } from '../types/chess';
import BoardAnnotations, { type BoardArrow, type GridPoint } from './BoardAnnotations';
import { getBoardDimensions } from './boardSize';
import { cellToSquare, displayGrid, isLightSquare, squareToCell, STANDARD_BOARD, type BoardGeometry } from '../logic/boardGeometry';
import { CAPABLANCA_GEOMETRY, CapablancaBoardEngine, type BoardRulesEngine, type CapablancaVariant } from '../logic/capablancaGame';
import { getE2ePerf, getE2eStateProbe } from './devOverlayRegistry';
import PromotionPicker from './PromotionPicker';
import { useBoardGestures } from './useBoardGestures';
import { useClearAnnotationsOnMove } from './useClearAnnotationsOnMove';
import ReserveTray from './ReserveTray';
import type { CrazyhouseState, ReservePieceType } from '../logic/crazyhouse';
import Piece from './Piece';
import Square from './Square';

export interface PremoveIntent {
  from: string;
  to: string;
  promotion?: Move['promotion'];
}

interface ChessBoardProps {
  fen: string;
  onMove: (move: Move, fen: string) => void;
  disabled?: boolean;
  chess960?: boolean;
  initialFen?: string;
  /** Which side's pieces render at the bottom. Defaults to 'w' (White at bottom, as usual). */
  orientation?: PieceColor;
  /** The move that produced the current `fen` (from whichever position was displayed just
   * before it), if any — highlights its two squares and, when it looks like a genuine single
   * forward step (see the animation effect below), slides the piece in from origin to
   * destination instead of it just appearing at the destination. Pass `null`/omit for a
   * freshly-set-up board with no "last move" to show. */
  lastMove?: Move | null;
  /** Lets the player long-press-drag to draw arrows and tap-and-hold to highlight squares (see
   * BoardAnnotations) — cleared automatically whenever `fen` changes. Off by default; every game screen that shows a
   * 2-player board turns it on (Local, Bot, Online, Spectator, Engine vs Engine, Analysis; command #32: Online, Spectator and
   * Engine vs Engine were missing), and it works on ANY turn - `disabled` gates moves, never the gesture. Puzzles keep it off
   * (an arrow would be a hint). */
  enableAnnotations?: boolean;
  /** When set (to the local player's own color) and it isn't currently that color's turn, lets
   * the player select one of their own pieces and a destination anyway — instead of attempting a
   * real move, this calls `onPremove` with the raw (unvalidated) intent. The caller owns queuing/
   * executing/cancelling it once it's actually this color's turn (see OnlineGameScreen/
   * BotGameScreen's premove state) — ChessBoard itself doesn't preview legal targets for it, since
   * whether it's still legal can only really be known once it's actually that color's turn. */
  premoveColor?: PieceColor;
  onPremove?: (move: PremoveIntent) => void;
  /** Lightly highlights the 4 center squares (d4/d5/e4/e5) — the King of the Hill win condition —
   * so it's clear what the target is. Off by default; only screens actually playing that variant
   * turn it on. */
  kingOfTheHill?: boolean;
  /** Fog of War only — switches move interaction from legal moves (king-safety enforced) to
   * pseudo-legal moves (see ChessEngine.getPseudoLegalMoves/movePseudoLegal): a move is allowed
   * even if it leaves the mover's own king exposed, and landing on the enemy king is a normal,
   * allowed capture rather than something chess.js would otherwise refuse to generate. Also
   * suppresses check highlighting and the normal isGameOver() gate — see getStatus()'s own
   * chess.js-driven checkmate/stalemate detection, which doesn't apply to this variant at all
   * (rule: no check/checkmate concept); the caller alone decides when the game ends, via
   * `move.captured === 'k'` on whatever movePseudoLegal/onMove returns. */
  fogOfWar?: boolean;
  /** Giveaway (Antichess) only — see giveaway.ts. Like fogOfWar, switches move interaction to the
   * pseudo-legal generator (no check concept, capturable kings, no king-safety filtering), but
   * narrowed by the mandatory-capture rule via getGiveawayMoves, and the promotion picker also
   * offers a king. Also drops the normal isGameOver()/check highlighting; the caller decides when
   * the game ends (getGiveawayWinner). Mutually exclusive with every other variant. */
  giveaway?: boolean;
  /** Atomic chess only — see atomic.ts. The engine (constructed with { atomic: true }) answers
   * legal moves, check and game state itself, so unlike fogOfWar/giveaway this does NOT switch to the
   * pseudo-legal generator and normal check highlighting stays on (it is Atomic-aware). Capture-
   * promotions skip the piece picker (a queen is auto-picked: the new piece explodes with the
   * capturer, so every choice is identical), and a move's `exploded` pieces get a short flash/fade.
   * Mutually exclusive with every other variant. */
  atomic?: boolean;
  /** Duck Chess only — see duckChess.ts. A turn is TWO actions: after a regular move commits, the board
   * enters a "placing the duck" state (the post-move position is shown, every empty square except the
   * duck's own is highlighted) and only once a square is tapped does `onMove` fire — with the duck's
   * square on `move.duck`, as one atomic turn (nothing is handed to the caller before that, so clocks,
   * history and the opponent only ever see complete turns). A move that captures a king ends the game at
   * once, with no placement. Tapping the piece that just moved takes the move back. Like Fog of War this
   * uses the pseudo-legal generator (no check concept), with the duck blocking. */
  duckChess?: boolean;
  /** Duck Chess: where the duck stands in the position `fen` (null before White's first move). */
  duckSquare?: string | null;
  /** Duck Chess: told whenever the board enters/leaves the "placing the duck" state, so the screen can
   * say so in its status line. */
  onDuckPlacementChange?: (placing: boolean) => void;
  /** Giveaway only - the player tapped one of their own pieces that cannot move because a capture is mandatory (and the pieces that CAN capture are
   * ringed). The screen answers with the "A capture is mandatory" message (MandatoryCaptureBanner / useCaptureNudge). */
  onMandatoryCaptureBlocked?: () => void;
  /** Spell Chess only — see spellChess.ts. A turn is "optionally cast a spell, THEN make a move" — the
   * reverse order of Duck Chess's "move, then place the duck", but the same shape: this component owns
   * the in-progress cast (see pendingCast/castMode below) and only calls `onMove` once a real move is
   * made, with the cast (if any) attached as `move.spell`. `spellState` is the charges/cooldowns/pending
   * freeze+jump carried in from the PREVIOUS ply (GameHistoryEntry.spellState, or
   * spellChess.initialSpellChessState() before White's first move) — this component derives
   * frozenSquares/jumpSquare/freezeEscapeActive from it (plus whatever is being cast THIS turn) itself,
   * rather than have the caller duplicate that math. The caller is only responsible for advancing
   * `spellState` for the NEXT render once `onMove` reports a committed `move.spell` (see
   * LocalGameScreen/BotGameScreen: castFreeze/castJump then afterSpellChessMove, mirroring how they
   * already derive duckSquare from history). Mutually exclusive with every other variant. */
  spellChess?: boolean;
  spellState?: SpellChessState;
  /** Horde only — see horde.ts. Every engine this board builds gets { horde: true } (which implies skipValidation: a
   * Horde FEN has no White king), so the rank-1 double step is offered and chess.js's draw rules are not trusted. */
  horde?: boolean;
  /** Racing Kings only — see racingKings.ts. Every engine this board builds gets { racingKings: true }, so a move that
   * gives check is simply not offered (no dot, no move). Mutually exclusive with every other variant. */
  racingKings?: boolean;
  /** Torpedo only — see torpedo.ts. Every engine this board builds gets { torpedo: true }, so a pawn is offered its double step
   * from any rank (a dot two squares ahead) and en passant works after it. Premoves are not offered (the premove logic knows
   * only the ordinary pawn). Mutually exclusive with every other variant. */
  torpedo?: boolean;
  /** Knightmate only — see knightmate.ts. Every engine this board builds gets { knightmate: true }; the royal knight ('k') and the commoner ('m') are drawn
   * from the theme's knight / king with a badge (Piece.tsx), and the promotion picker offers queen, rook, bishop and commoner. Premoves are not offered.
   * Mutually exclusive with every other variant. */
  knightmate?: boolean;
  /** Crazyhouse only — see crazyhouse.ts. A turn is ONE action: an ordinary move, or a DROP — tap a piece in the reserve tray under
   * the board, then a highlighted square (the legal squares come from the engine, so pawn ranks and check-blocking are
   * honoured). `crazyhouseState` is the reserves/promoted set for the position shown (carried per ply, not in the fen); the
   * committed Move carries the new state in `move.crazyhouse` (and `move.drop` for a drop). Unlike Duck Chess this is NOT a
   * two-step turn: a drop commits the instant its square is tapped. */
  crazyhouse?: boolean;
  crazyhouseState?: CrazyhouseState;
  /**
   * Capablanca / Capablanca Random (command #77): `fen` is a 10 x 8 FEN of that variant and the board plays it through the capablanca engine
   * (CapablancaBoardEngine, logic/capablancaGame.ts) on the 10 x 8 geometry: the same touches, selection, legal targets, last move, check and promotion picker
   * (Q, R, B, N, A, C). A castling king is moved onto its destination or onto its rook. No premoves (Local only for now). Pass `geometry={CAPABLANCA_GEOMETRY}` with it.
   */
  capablanca?: CapablancaVariant;
  /** Fog of War only — the squares currently visible to the LOCAL viewer. Squares outside this
   * set render fogged (see Square's isFogged) regardless of what `fen`/the engine actually has
   * there: for Local/Bot this is still the true fen client-side (there's no network boundary to
   * protect there, just a display-correctness concern), and for Online the fen arriving here is
   * already server-redacted, but a blank square in a redacted fen is ambiguous between "known
   * empty" and "fogged" — this set is what actually disambiguates the two. Omit entirely outside
   * Fog of War (undefined means "nothing is fogged").
   */
  visibleSquares?: Set<string>;
  /**
   * The board's files x ranks (logic/boardGeometry.ts; Capablanca C0, command #74): its width and height, its touches, its arrows and its square <-> cell map. Absent: STANDARD_BOARD (8 x 8),
   * what every caller uses today. Pass a stable object (a module constant): a new object on every render would rebuild the drawn grid every render.
   */
  geometry?: BoardGeometry;
  /**
   * Capablanca C3 (command #78): the square size, in dp, chosen by the caller's own layout (the landscape Capablanca screen: logic/capablancaLandscapeLayout.ts).
   * Absent: getBoardDimensions (the portrait sizes, its 400 dp width cap included), what every other caller uses.
   */
  squareSizeOverride?: number;
}

const KING_OF_THE_HILL_SQUARES = ['d4', 'd5', 'e4', 'e5'];
// Stable (never-recreated) empty array for the "nothing frozen" case below — a fresh `[]` literal
// on every render would be a new reference each time, defeating the `engine` useMemo's dependency
// check for every variant, not just Spell Chess (see its own `spellFrozenSquares` doc comment).
const NO_FROZEN_SQUARES: string[] = [];

const ANIMATION_DURATION_MS = 200;
// Atomic explosion flash/fade: starts when the sliding piece lands, then fades out over this long.
const EXPLOSION_DURATION_MS = 450;

/** The side to move in a FEN string, read directly off its own 2nd field — far cheaper than
 * building a whole ChessEngine just to call getTurn() when all that's needed is this one field
 * (see the Spell Chess derivations above, which need it before `engine` itself exists). */
function turnFromFen(fen: string): PieceColor {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

// The square <-> display cell map (and the board's width x height, its touches and its arrows) come from the board's GEOMETRY (logic/boardGeometry.ts, command #74):
// never a literal 8 / 7 here. Every caller today passes none, i.e. STANDARD_BOARD (8 x 8), so nothing on screen changed (Capablanca C0).

function ChessBoard({
  fen,
  onMove,
  disabled,
  chess960,
  initialFen,
  orientation = 'w',
  lastMove,
  enableAnnotations = false,
  premoveColor,
  onPremove,
  kingOfTheHill = false,
  fogOfWar = false,
  giveaway = false,
  atomic = false,
  duckChess = false,
  duckSquare = null,
  onDuckPlacementChange,
  onMandatoryCaptureBlocked,
  spellChess = false,
  horde = false,
  racingKings = false,
  torpedo = false,
  knightmate = false,
  crazyhouse = false,
  crazyhouseState,
  spellState,
  visibleSquares,
  geometry = STANDARD_BOARD,
  capablanca,
  squareSizeOverride,
}: ChessBoardProps) {
  // A Capablanca game is ALWAYS drawn on its engine's 10 x 8 geometry: the caller passes CAPABLANCA_GEOMETRY, and a board that would draw it on another grid fails loudly.
  if (capablanca && geometry !== CAPABLANCA_GEOMETRY) throw new Error('ChessBoard: a Capablanca game needs geometry={CAPABLANCA_GEOMETRY}');
  const { width, height } = useWindowDimensions();
  // The board is the SAME size in every variant, Spell Chess included — its Freeze/Jump row is made to fit by trimming
  // spacing elsewhere (GameScreenBody's `compact`), never by shrinking this. See SPELL_BAR_HEIGHT below.
  // `boardSize` is the board's WIDTH (`files` squares), `boardHeight` its height (`ranks` squares): the same number on 8 x 8. The square fits both the width and the height budget.
  const fitted = getBoardDimensions(width, height, geometry);
  const { squareSize, width: boardSize, height: boardHeight } =
    squareSizeOverride === undefined ? fitted : { squareSize: squareSizeOverride, width: squareSizeOverride * geometry.files, height: squareSizeOverride * geometry.ranks };
  const boardTheme = useActiveBoardTheme();
  const pieceTheme = useActivePieceTheme();

  // skipValidation: Online Fog of War's `fen` is server-redacted and can legitimately be missing
  // a king the viewer can't currently see — see ChessEngine's own doc comment on the option.
  // Giveaway also skips validation: a captured king leaves later fens without one, like Fog of War.
  const usesPseudoLegalMoves = fogOfWar || giveaway || duckChess;
  // Spell Chess: a king captured via Jump leaves a FEN missing a king, same as Duck Chess/Fog of
  // War/Giveaway — see ChessEngine's own doc comment on skipValidation. Ordinary moves otherwise
  // still go through chess.js's own strict legality (see moveSpellChess), unaffected by this.
  const needsSkipValidation = usesPseudoLegalMoves || spellChess || horde;
  // Duck Chess: while the duck is being placed the board shows the position AFTER the just-made move (which
  // the caller has not been told about yet — see pendingDuck below); otherwise it is simply `fen`.
  const [pendingDuck, setPendingDuck] = useState<{ move: Move; fen: string } | null>(null);
  const shownFen = pendingDuck ? pendingDuck.fen : fen;

  // Spell Chess only (see spellChess.ts and the `spellChess`/`spellState` prop doc comments above):
  // a turn here is "optionally cast a spell, THEN make a move", assembled entirely within this
  // component the same way Duck Chess assembles "move, then place the duck" via pendingDuck above —
  // `castMode` is "the player just tapped Freeze/Jump and is now picking a target square" (an active
  // UI mode, nothing committed yet); `pendingCast` is "a target has been picked" (committed to this
  // turn, but NOT yet to game state — no charge is spent until the move itself actually lands, see
  // handleSquarePress/finishRegularMove). Both reset whenever `fen` changes (a move actually landed,
  // the game was reset, Undo, etc.) via the same effect pendingDuck/selectedSquare already use.
  const [castMode, setCastMode] = useState<'freeze' | 'jump' | null>(null);
  const [pendingCast, setPendingCast] = useState<SpellCast | null>(null);
  // The 3x3 zone a committed Freeze cast would cover — only ever read for a `pendingCast` of that
  // type, computed once here rather than at each of its few call sites below.
  const pendingFreezeZone = pendingCast?.type === 'freeze' ? pendingCast.squares : null;
  // Squares immobilized for the CURRENT mover this ply (the opponent's Freeze cast last turn) — see
  // ChessEngineOptions.spellChess. Never affected by what the mover themselves is casting THIS turn
  // (Freeze only ever restricts the opponent's NEXT move, never the caster's own current one).
  const spellFrozenSquares = spellChess && spellState ? frozenSquaresFor(spellState, turnFromFen(shownFen)) : NO_FROZEN_SQUARES;
  // The square currently "jumpable" for this move: whatever the mover is casting Jump on RIGHT NOW
  // takes effect immediately for their own upcoming move (see spellChess.ts's own doc comment on
  // Jump's timing); otherwise whatever is still active from state (an opponent's Jump cast last turn,
  // still live for this one reply — see spellChess.activeJumpSquare).
  const spellJumpSquare = !spellChess ? null : pendingCast?.type === 'jump' ? pendingCast.square : spellState ? activeJumpSquare(spellState) : null;
  // True only when the mover is in check right now AND the Freeze zone they are actively casting (not
  // one carried over from state — see spellChess.checkIsWaivedByFreeze) covers every checking piece.
  // Computed from a throwaway engine on the pre-cast position (cheap, and this is already recomputed
  // on every render regardless) rather than threading the real `engine` through before it exists.
  const spellFreezeEscapeActive =
    spellChess && pendingFreezeZone
      ? checkIsWaivedByFreeze(new ChessEngine(shownFen, { skipValidation: true }), turnFromFen(shownFen), pendingFreezeZone)
      : false;

  const engine = useMemo(
    () =>
      // Capablanca: the 10 x 8 engine behind the board's engine interface (BoardRulesEngine: only those methods are ever called on it - no variant flag above is set).
      capablanca ? (new CapablancaBoardEngine(shownFen, capablanca) as BoardRulesEngine as ChessEngine) : new ChessEngine(shownFen, {
        chess960,
        initialFen,
        skipValidation: needsSkipValidation,
        giveaway,
        atomic,
        duckChess,
        duckSquare,
        spellChess,
        horde,
        racingKings,
        torpedo,
        knightmate,
        crazyhouse,
        crazyhouseState,
        frozenSquares: spellFrozenSquares,
        jumpSquare: spellJumpSquare,
        freezeEscapeActive: spellFreezeEscapeActive,
      }),
    [capablanca, shownFen, chess960, initialFen, needsSkipValidation, giveaway, atomic, duckChess, duckSquare, spellChess, horde, racingKings, torpedo, knightmate, crazyhouse, crazyhouseState, spellFrozenSquares, spellJumpSquare, spellFreezeEscapeActive]
  );
  const board = useMemo(() => engine.getBoard(), [engine]);
  // Black's orientation turns the board over (both axes); a square's light/dark colour belongs to the SQUARE (isLightSquare), so it is the same for
  // either orientation and on any geometry — only the render order (and thus what's "at the bottom") changes; square-id-based logic (selection,
  // legal moves, clicks) is unaffected.
  // The cells as drawn come from the geometry (displayGrid), each filled with the engine's square of that name (the SAME object, so an unchanged square stays unchanged), or an empty
  // square where the engine has none (a 10 x 8 board before C1 gives it a 10 x 8 position). On 8 x 8 this is exactly the engine's board, reversed for Black.
  const displayRows = useMemo(() => {
    const bySquare = new Map(board.flat().map((cell) => [cell.square, cell] as const));
    return displayGrid(geometry, orientation).map((row) => row.map((square) => bySquare.get(square) ?? { square, piece: null }));
  }, [board, orientation, geometry]);
  const turn = engine.getTurn();
  // Fog of War has no checkmate/stalemate concept at all, and chess.js's own isGameOver() can
  // still (correctly, but irrelevantly) report one once a position reaches such a pattern via
  // movePseudoLegal — the caller alone decides when a Fog of War game ends (king capture), via
  // the `disabled` prop, so this never gates input itself in that mode.
  const gameOver = usesPseudoLegalMoves ? false : engine.isGameOver();
  const status = engine.getStatus();

  // Reuses the same check/checkmate detection already driving status text and game-end logic
  // elsewhere (ChessEngine.getStatus(), itself chess.js's own isCheck()/isCheckmate()) rather
  // than a second detector — isCheck()/isCheckmate() are always about the side TO MOVE, so this
  // naturally covers "my king" or "the opponent's king" depending on whose turn it now is, in
  // every mode (including Chess960, since it's derived from the same board/turn everything else
  // already uses). Checkmate intentionally keeps this highlighted (status stays 'checkmate'),
  // same as check. Never highlighted in Fog of War — check isn't announced there at all.
  const checkedKingSquare = useMemo(() => {
    if (usesPseudoLegalMoves || (status !== 'check' && status !== 'checkmate')) return null;
    for (const row of board) {
      for (const square of row) {
        if (square.piece?.type === 'k' && square.piece.color === turn) return square.square;
      }
    }
    return null;
  }, [board, turn, status, usesPseudoLegalMoves]);

  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);

  // A human move that promotes a pawn is frozen here until they pick the piece — see
  // handleSquarePress/completePromotion. `kind` records whether it resolves into a real move or a
  // queued premove once chosen.
  // Crazyhouse: the reserve piece picked up to drop, waiting for a square (null = none). Reset whenever the position changes.
  const [dropPiece, setDropPiece] = useState<ReservePieceType | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string; color: PieceColor; kind: 'move' | 'premove' } | null>(null);

  useEffect(() => {
    setSelectedSquare(null);
    setPendingPromotion(null);
    setPendingDuck(null);
    setCastMode(null);
    setPendingCast(null);
    setDropPiece(null);
  }, [fen]);

  // Lets the screen show "place the duck" while a turn is half-made.
  const placingDuck = pendingDuck !== null;
  useEffect(() => {
    onDuckPlacementChange?.(placingDuck);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placingDuck]);
  // The previewed move is already on the board when the turn is committed, so its slide animation is skipped.
  const skipAnimationRef = useRef(false);

  // Arrows/highlights (see BoardAnnotations) — cleared when the position changes (a move played, a
  // rewind/forward through history, a "New Game"), and ONLY then: the shared invariant in
  // logic/annotationLifecycle.ts. Classic chess has no pass/skip, so the FEN is exactly that epoch.
  const [arrows, setArrows] = useState<BoardArrow[]>([]);
  const [highlights, setHighlights] = useState<GridPoint[]>([]);

  useClearAnnotationsOnMove(fen, () => {
    setArrows([]);
    setHighlights([]);
    clearLiveArrow();
  });

  // Slide animation: a moving piece "sprite" overlaid on top of the static grid, translated from
  // the origin square's pixel position to the destination's over ANIMATION_DURATION_MS. The
  // destination square's own (already-updated) piece is hidden for the duration so it doesn't
  // just appear there instantly underneath the incoming sprite (see `hidePiece` below).
  const animatedOffset = useRef(new Animated.ValueXY()).current;
  const [slidingMove, setSlidingMove] = useState<{ to: string; piece: PieceModel } | null>(null);
  const prevFenRef = useRef(fen);

  // Atomic explosion overlay (see the animation effect below): the pieces a capture just removed, one
  // per square (a later entry wins a shared square), shown fading out under a flash.
  const explosionProgress = useRef(new Animated.Value(0)).current;
  const explosionRunRef = useRef(0);
  const [explosion, setExplosion] = useState<ExplodedPiece[] | null>(null);

  useEffect(() => {
    const prevFen = prevFenRef.current;
    prevFenRef.current = fen;
    if (skipAnimationRef.current) {
      skipAnimationRef.current = false;
      return;
    }
    if (!lastMove || prevFen === fen) return;

    // Fog of War: the sliding sprite below is a separate overlay rendered on top of the whole
    // grid, entirely outside Square's own fog check — animating it for a move whose squares
    // aren't in the viewer's own current visibility would show the piece moving in full view for
    // the animation's duration, then hide it, a flash leak of exactly the information this mode
    // exists to hide. Skipping the animation outright and letting the static (correctly fogged)
    // board render directly is what actually prevents that — not narrowing the sprite's own
    // visuals, since by the time any narrowing could apply the leak has already happened.
    if (visibleSquares && (!visibleSquares.has(lastMove.from) || !visibleSquares.has(lastMove.to))) return;

    // Only animate when the position just before this one actually had the mover's piece
    // sitting on `lastMove.from` — i.e. this really is one forward step from what was just on
    // screen, not e.g. a jump to an arbitrary position while scrubbing move history. A relatively
    // cheap, self-verifying check rather than threading a separate "did a live move just happen"
    // flag through every caller.
    let movingPiece: PieceModel | null = null;
    try {
      movingPiece = new ChessEngine(prevFen, { chess960, initialFen, skipValidation: needsSkipValidation, giveaway, atomic, duckChess, horde, racingKings, torpedo, knightmate }).getPieceAt(lastMove.from);
    } catch {
      movingPiece = null;
    }
    if (!movingPiece) return;

    const from = squareToCell(geometry, lastMove.from, orientation);
    const to = squareToCell(geometry, lastMove.to, orientation);
    if (!from || !to) return; // a square that is not on this board: nothing to slide
    animatedOffset.setValue({ x: from.col * squareSize, y: from.row * squareSize });
    setSlidingMove({ to: lastMove.to, piece: movingPiece });

    Animated.timing(animatedOffset, {
      toValue: { x: to.col * squareSize, y: to.row * squareSize },
      duration: ANIMATION_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      // The web Animated implementation doesn't support the native driver at all — this only
      // ever runs the JS-driven timing loop there regardless, but passing true anyway causes it
      // to log a dev warning on every single move.
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => setSlidingMove(null));

    // Atomic: once the capturing piece has landed, flash the blast and fade out what it destroyed.
    // Purely visual — the board underneath already shows the post-explosion position.
    if (lastMove.exploded && lastMove.exploded.length > 0) {
      const run = ++explosionRunRef.current;
      explosionProgress.stopAnimation();
      explosionProgress.setValue(0);
      setExplosion(lastMove.exploded);
      Animated.sequence([
        Animated.delay(ANIMATION_DURATION_MS),
        Animated.timing(explosionProgress, {
          toValue: 1,
          duration: EXPLOSION_DURATION_MS,
          easing: Easing.out(Easing.quad),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start(() => {
        if (explosionRunRef.current === run) setExplosion(null);
      });
    }
    // Only `fen` actually needs to retrigger this — lastMove/chess960/initialFen/orientation/
    // squareSize are all read fresh from the closure at the moment `fen` changes, which is
    // exactly when they're relevant (the move that produced this new fen).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen]);

  // Premove mode: true only while it's genuinely NOT premoveColor's turn — once it becomes their
  // turn, this is exactly normal play again (the caller is expected to have already applied/
  // cancelled any pending premove by then, see OnlineGameScreen/BotGameScreen).
  const isPremoveMode = premoveColor !== undefined && premoveColor !== turn;
  const selectableColor = isPremoveMode ? premoveColor : turn;
  // Fog of War: pseudo-legal targets (see ChessBoard's own fogOfWar doc comment) instead of
  // king-safety-filtered legal ones — getPseudoLegalMoves already generates for `selectableColor`
  // regardless of whose turn it actually is, which is also what makes this correct in premove mode.
  // Giveaway: the same pseudo-legal primitive, collapsed to mandatory captures when any exist.
  // Duck Chess: while the duck is being placed the "targets" are the squares it may go to instead.
  // (memoized, command #33: this used to generate the moves again on every render of the board - each touch-move of a drawn arrow, each parent render - on a phone's JavaScript thread)
  const legalTargets = useMemo(() => {
    if (pendingDuck) return getLegalDuckPlacementSquares(engine, duckSquare);
    if (dropPiece) return engine.getLegalDropSquares(dropPiece);
    if (selectedSquare && !isPremoveMode) {
      if (giveaway) return getGiveawayMoves(engine, selectedSquare).map((m) => m.to);
      if (fogOfWar || duckChess) {
        return engine
          .getPseudoLegalMoves(selectableColor)
          .filter((m) => m.from === selectedSquare)
          .map((m) => m.to);
      }
      return engine.getLegalMoves(selectedSquare);
    }
    return [];
  }, [pendingDuck, duckSquare, dropPiece, selectedSquare, isPremoveMode, giveaway, fogOfWar, duckChess, engine, selectableColor]);

  // Giveaway: the pieces that can capture, ringed on the board while a capture is mandatory and it is this board's player to move.
  const captureSquares = useMemo(
    () => (giveaway && !disabled && !gameOver && !isPremoveMode && !pendingDuck ? getGiveawayCapturingSquares(engine) : []),
    [giveaway, disabled, gameOver, isPremoveMode, pendingDuck, engine]
  );

  /** Applies a human move on a SCRATCH engine (never the memoized one — see handleSquarePress) and
   * returns the resulting move + fen, or null if the position doesn't allow it. In Giveaway the
   * attempted move is first checked against getGiveawayMoves: unlike Fog of War, not every
   * pseudo-legal move is legal there (mandatory capture can rule it out), so movePseudoLegal alone
   * would be too permissive a gate. */
  const tryMove = (from: string, to: string, promotion?: Move['promotion']): { move: Move; fen: string } | null => {
    if (capablanca) {
      const capablancaEngine = new CapablancaBoardEngine(fen, capablanca);
      const played = capablancaEngine.move(from, to, promotion);
      return played ? { move: played, fen: capablancaEngine.getFen() } : null;
    }
    const moveEngine = new ChessEngine(fen, {
      chess960,
      initialFen,
      skipValidation: needsSkipValidation,
      giveaway,
      atomic,
      duckChess,
      duckSquare,
      spellChess,
      horde,
      racingKings,
      torpedo,
      knightmate,
      crazyhouse,
      crazyhouseState,
      frozenSquares: spellFrozenSquares,
      jumpSquare: spellJumpSquare,
      freezeEscapeActive: spellFreezeEscapeActive,
    });
    if (giveaway && !getGiveawayMoves(moveEngine, from).some((m) => m.to === to && m.promotion === promotion)) return null;
    const move = usesPseudoLegalMoves ? moveEngine.movePseudoLegal(from, to, promotion) : moveEngine.move(from, to, promotion);
    return move ? { move, fen: moveEngine.getFen() } : null;
  };

  /** Duck Chess: a regular move was just made — a king capture ends the game (no placement), anything else
   * freezes the turn until the duck is put somewhere (see handleDuckPlacementPress). Spell Chess: whatever
   * was committed to `pendingCast` this turn (if anything) rides along on `move.spell` — nothing is told
   * to the caller about a cast until the move it preceded actually lands (see the `spellChess`/`spellState`
   * prop doc comment above), mirroring how Duck Chess's own `duck` field is attached, just the other way
   * round in turn order. */
  const finishRegularMove = (result: { move: Move; fen: string }) => {
    setSelectedSquare(null);
    const move = spellChess && pendingCast ? { ...result.move, spell: pendingCast } : result.move;
    setCastMode(null);
    setPendingCast(null);
    if (duckChess && move.captured !== 'k') {
      setPendingDuck({ move, fen: result.fen });
      return;
    }
    onMove(move, result.fen);
  };

  const handleDuckPlacementPress = (square: string) => {
    if (!pendingDuck) return;
    if (square === pendingDuck.move.to) {
      setPendingDuck(null); // the player took the move back
      return;
    }
    if (!legalTargets.includes(square)) return; // (a pending duck: the targets ARE the duck's placement squares)
    const committed: Move = { ...pendingDuck.move, duck: square };
    skipAnimationRef.current = true;
    setPendingDuck(null);
    onMove(committed, pendingDuck.fen);
  };

  const selectOwnPiece = (square: string) => {
    setDropPiece(null);
    const squareData = board.flat().find((s) => s.square === square);
    if (squareData?.piece && squareData.piece.color === selectableColor) {
      // Giveaway: a capture is mandatory and this piece cannot make one - say so instead of selecting a piece with nothing to show.
      if (captureSquares.length > 0 && !captureSquares.includes(square)) {
        setSelectedSquare(null);
        onMandatoryCaptureBlocked?.();
        return;
      }
      setSelectedSquare(square);
    } else {
      setSelectedSquare(null);
    }
  };

  /** Crazyhouse: commits a drop. Built on a throwaway engine from the SAME (fen, state) the board shows, like tryMove, so
   * the engine that validates it is the one the rest of the app agrees with; the move carries the new reserves. */
  const handleDrop = (piece: ReservePieceType, square: string) => {
    const dropEngine = new ChessEngine(fen, { crazyhouse: true, crazyhouseState });
    const move = dropEngine.drop(piece, square);
    if (!move) return;
    setDropPiece(null);
    skipAnimationRef.current = true;
    onMove(move, dropEngine.getFen());
  };

  const handleSquarePress = (square: string) => {
    if (disabled || gameOver || pendingPromotion) return;
    getE2ePerf()?.start(selectedSquare === null ? 'select' : 'move', 'board-2p'); // (end-to-end build only: the latency from this tap to the committed state; src/dev/e2ePerf.ts)

    // Crazyhouse: a reserve piece is picked up — a tap on one of its legal squares drops it; a tap anywhere else puts it
    // back and carries on as an ordinary tap (so tapping one of your own pieces selects it in one go).
    if (dropPiece) {
      if (legalTargets.includes(square)) {
        handleDrop(dropPiece, square);
        return;
      }
      setDropPiece(null);
    }

    // Spell Chess: while picking a target for Freeze/Jump (see the spell bar below), a tap commits
    // that target to `pendingCast` instead of going anywhere near normal piece selection/movement —
    // Freeze accepts any square as its 3x3 center; Jump only an occupied one (an empty target just
    // has nothing to jump over, so the tap is ignored rather than committing a no-op cast).
    if (castMode) {
      if (castMode === 'freeze') {
        setPendingCast({ type: 'freeze', center: square, squares: getFreezeZoneSquares(square) });
        setCastMode(null);
      } else if (engine.getPieceAt(square)) {
        setPendingCast({ type: 'jump', square });
        setCastMode(null);
      }
      return;
    }

    if (pendingDuck) {
      handleDuckPlacementPress(square);
      return;
    }

    if (!selectedSquare) {
      selectOwnPiece(square);
      return;
    }

    if (selectedSquare === square) {
      setSelectedSquare(null);
      return;
    }

    if (isPremoveMode) {
      const squareData = board.flat().find((s) => s.square === square);
      if (squareData?.piece && squareData.piece.color === selectableColor) {
        setSelectedSquare(square); // reselect a different piece to premove instead
        return;
      }
      const premovingPiece = board.flat().find((s) => s.square === selectedSquare)?.piece;
      if (premovingPiece && isPromotionMove(premovingPiece, square)) {
        setPendingPromotion({ from: selectedSquare, to: square, color: premovingPiece.color, kind: 'premove' });
        return;
      }
      onPremove?.({ from: selectedSquare, to: square });
      setSelectedSquare(null);
      return;
    }

    if (legalTargets.includes(square)) {
      // A pawn reaching its last rank — by a plain push or a capture alike — is never completed
      // automatically: the move is held until the player picks the promotion piece.
      const movingPiece = board.flat().find((s) => s.square === selectedSquare)?.piece;
      // Atomic: a promoting CAPTURE explodes the new piece with the capturer, so every choice gives the
      // same board — skip the picker and promote to a queen. Quiet promotions still ask.
      let autoPromotion: Move['promotion'];
      if (movingPiece && isPromotionMove(movingPiece, square)) {
        if (atomic && board.flat().some((s) => s.square === square && s.piece !== null)) {
          autoPromotion = 'q';
        } else {
          setPendingPromotion({ from: selectedSquare, to: square, color: movingPiece.color, kind: 'move' });
          return;
        }
      }

      // A scratch engine, NOT the memoized `engine` above — ChessEngine.move()/movePseudoLegal()
      // mutate chess.js's internal board state in place rather than returning a new instance. If
      // this called them on the memoized `engine`, it would silently fall out of sync with its
      // own useMemo cache key (still `fen`, the OLD position) the instant the move is applied —
      // for the whole window between now and the parent's re-render with the new `fen` prop (an
      // async setState), any OTHER render triggered in between (a different piece of state
      // changing) would reuse the memoized-but-now-mutated `engine` instead of recomputing it,
      // reading the NEW position's data while every other derived value on this render still
      // reflects the OLD `fen`. A disposable engine built from the same fen/options keeps the
      // memoized one untouched until the parent legitimately updates `fen`.
      const result = tryMove(selectedSquare, square, autoPromotion);
      if (result) {
        finishRegularMove(result);
        return;
      }
    }

    selectOwnPiece(square);
  };

  // Tap outside the board deselects, same as tapping inside it on an empty/unrelated square does.
  // The board's own PanResponder can only ever see touches that land on the board itself, so this
  // listens to the app-wide touch signal instead (see screenTouches.ts / App.tsx). Only subscribed
  // while something is actually selected, and skipped while the promotion picker is up (that has its
  // own full-screen cancel). The touch is NOT consumed — a tap on Resign/Hint/Undo etc. still does
  // its own job as well; this just also clears the selection.
  useEffect(() => {
    if (!selectedSquare || pendingPromotion) return;
    return subscribeToScreenTouches((pageX, pageY) => {
      boardContainerRef.current?.measure((_x, _y, width, height, boardPageX, boardPageY) => {
        if (!isTouchInside(pageX, pageY, { x: boardPageX, y: boardPageY, width, height })) {
          setSelectedSquare(null);
        }
      });
    });
  }, [selectedSquare, pendingPromotion]);

  // Cancelling also deselects the pawn, so the player is back to a clean "nothing selected" state.
  const cancelPromotion = () => {
    setPendingPromotion(null);
    setSelectedSquare(null);
  };

  const completePromotion = (piece: PromotionPiece) => {
    if (!pendingPromotion) return;
    const { from, to, kind } = pendingPromotion;
    setPendingPromotion(null);
    if (kind === 'premove') {
      onPremove?.({ from, to, promotion: piece });
      setSelectedSquare(null);
      return;
    }
    // A scratch engine, never the memoized one — see handleSquarePress's own explanation above.
    const result = tryMove(from, to, piece);
    if (result) finishRegularMove(result);
  };

  // --- Touch handling for the whole grid: a quick tap behaves exactly like a per-square press (see handleSquarePress above); a
  // long-press-and-drag draws an arrow (or, released back on the same square, toggles a highlight there) when `enableAnnotations` is
  // on. The mechanics (one PanResponder on the container, fresh offset measurement, tap-vs-drag by distance) are shared with the
  // 4 Player board and live in useBoardGestures; this board only says what a display cell MEANS (its own orientation mapping).
  const {
    containerRef: boardContainerRef,
    onLayout: onBoardLayout,
    panHandlers,
    liveArrow,
    clearLiveArrow,
  } = useBoardGestures({
    squareSize,
    rows: geometry.ranks,
    cols: geometry.files,
    enableAnnotations,
    onTap: (cell) => {
      const square = cellToSquare(geometry, cell, orientation);
      if (square !== null) handleSquarePress(square);
    },
    onArrow: (from, to) => setArrows((prev) => [...prev, { from, to }]),
    onHighlight: (cell) =>
      setHighlights((prev) =>
        prev.some((p) => p.row === cell.row && p.col === cell.col) ? prev.filter((p) => !(p.row === cell.row && p.col === cell.col)) : [...prev, cell]
      ),
  });

  const E2eProbe = getE2eStateProbe();

  // Atomic explosion overlay values (see the animation effect): one cell per square the blast cleared.
  const explosionCells = explosion ? [...new Map(explosion.map((e) => [e.square, e])).values()] : [];
  const flashOpacity = explosionProgress.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.9, 0] });
  const flashScale = explosionProgress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1.6] });
  const ghostOpacity = explosionProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });

  return (
    <>
      <View style={styles.border}>
        <View
          ref={boardContainerRef}
          onLayout={onBoardLayout}
          style={[styles.board, { width: boardSize, height: boardHeight }]}
          testID="chess-board"
          accessibilityLabel="Chess board"
          {...panHandlers}
        >
        {displayRows.map((row, rowIndex) =>
          row.map((square, colIndex) => (
            <Square
              key={square.square || `${rowIndex}-${colIndex}`}
              data={square}
              isLight={isLightSquare(geometry, square.square)}
              isSelected={square.square === selectedSquare}
              isLegalTarget={legalTargets.includes(square.square)}
              isCapturer={captureSquares.includes(square.square)}
              isChecked={square.square === checkedKingSquare}
              isLastMove={square.square === lastMove?.from || square.square === lastMove?.to}
              isKingOfTheHillTarget={kingOfTheHill && KING_OF_THE_HILL_SQUARES.includes(square.square)}
              hidePiece={slidingMove !== null && square.square === slidingMove.to}
              isFogged={visibleSquares !== undefined && !visibleSquares.has(square.square)}
              isDuck={duckChess && square.square === duckSquare}
              isFrozen={spellChess && spellFrozenSquares.includes(square.square)}
              isPendingFreeze={spellChess && pendingFreezeZone !== null && pendingFreezeZone.includes(square.square)}
              isPromoted={crazyhouse && !!crazyhouseState && crazyhouseState.promoted.includes(square.square)}
              isJumpSquare={spellChess && square.square === spellJumpSquare}
              size={squareSize}
              lightColor={boardTheme.lightColor}
              darkColor={boardTheme.darkColor}
              pieceImages={pieceTheme.images}
              knightmate={knightmate}
            />
          ))
        )}

        {enableAnnotations && (
          <BoardAnnotations squareSize={squareSize} rows={geometry.ranks} cols={geometry.files} arrows={arrows} highlights={highlights} liveArrow={liveArrow} />
        )}

        {/* DEV ONLY, the Android end-to-end build: the board's state for the driver (src/dev/E2eStateProbe.tsx). Null everywhere else. */}
        {E2eProbe && <E2eProbe channel="board-2p" rectOf={boardContainerRef} state={{ fen, turn, selected: selectedSquare, orientation, legal: legalTargets.length, lastMove: lastMove ? [lastMove.from, lastMove.to] : null, arrows: arrows.length, marked: highlights.length, disabled: disabled === true }} />}

        {explosionCells.map(({ square, piece }) => {
          const cell = squareToCell(geometry, square, orientation);
          if (cell === null) return null;
          const { row, col } = cell;
          return (
            <Animated.View
              key={`explosion-${square}`}
              pointerEvents="none"
              style={[styles.explosionCell, { left: col * squareSize, top: row * squareSize, width: squareSize, height: squareSize }]}
            >
              <Animated.View
                style={[
                  styles.explosionFlash,
                  {
                    width: squareSize * 0.9,
                    height: squareSize * 0.9,
                    borderRadius: squareSize * 0.45,
                    opacity: flashOpacity,
                    transform: [{ scale: flashScale }],
                  },
                ]}
              />
              <Animated.View style={[styles.explosionGhost, { opacity: ghostOpacity }]}>
                <Piece piece={piece} images={pieceTheme.images} size={squareSize} knightmate={knightmate} />
              </Animated.View>
            </Animated.View>
          );
        })}

        {slidingMove && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.slidingPiece,
              {
                width: squareSize,
                height: squareSize,
                transform: [{ translateX: animatedOffset.x }, { translateY: animatedOffset.y }],
              },
            ]}
          >
            <Piece piece={slidingMove.piece} images={pieceTheme.images} size={squareSize} knightmate={knightmate} />
          </Animated.View>
        )}
      </View>
      </View>

      {/* Spell Chess only — "cast, then move": tap Freeze/Jump to enter castMode and pick a target
          (see handleSquarePress's own castMode branch above), or tap the pending-cast chip to back
          out of a cast already committed this turn (before the move that would spend it lands —
          see finishRegularMove). Charges shown are the side TO MOVE's own (`turn`, not a fixed
          color), since only they may cast right now. Disabled whenever input generally is
          (disabled/gameOver), and the OTHER spell button is disabled once one is mid-pick so only
          one spell is ever in flight, matching the "at most one spell per own turn" rule. */}
      {/* Crazyhouse only — both reserves in one fixed-height row (see ReserveTray). Tapping one of the side to move's chips picks
          that piece up; tapping it again, or any non-target square, puts it back. */}
      {crazyhouse && crazyhouseState && (
        <ReserveTray
          width={Math.max(boardSize, width - 32)}
          state={crazyhouseState}
          turn={turn}
          interactive={!disabled && !gameOver && !pendingPromotion}
          selected={dropPiece}
          canDrop={(piece) => engine.getLegalDropSquares(piece).length > 0}
          onSelect={(piece) => {
            setSelectedSquare(null);
            setDropPiece(dropPiece === piece ? null : piece);
          }}
        />
      )}

      {spellChess && spellState && (
        <View style={styles.spellBar}>
          <Pressable
            disabled={disabled || gameOver || pendingCast !== null || !canCastFreeze(spellState, turn) || castMode === 'jump'}
            onPress={() => setCastMode(castMode === 'freeze' ? null : 'freeze')}
            style={[
              styles.spellButton,
              castMode === 'freeze' && styles.spellButtonActive,
              (disabled || gameOver || pendingCast !== null || !canCastFreeze(spellState, turn) || castMode === 'jump') && styles.spellButtonDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Cast Freeze, ${spellState[turn].charges.freeze} remaining`}
          >
            <Text style={styles.spellButtonText}>❄️ Freeze ({spellState[turn].charges.freeze})</Text>
          </Pressable>
          <Pressable
            disabled={disabled || gameOver || pendingCast !== null || !canCastJump(spellState, turn) || castMode === 'freeze'}
            onPress={() => setCastMode(castMode === 'jump' ? null : 'jump')}
            style={[
              styles.spellButton,
              castMode === 'jump' && styles.spellButtonActive,
              (disabled || gameOver || pendingCast !== null || !canCastJump(spellState, turn) || castMode === 'freeze') && styles.spellButtonDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Cast Jump, ${spellState[turn].charges.jump} remaining`}
          >
            <Text style={styles.spellButtonText}>🌀 Jump ({spellState[turn].charges.jump})</Text>
          </Pressable>
          {castMode && (
            <Text style={styles.spellHint} numberOfLines={1}>
              {castMode === 'freeze' ? 'Tap the center square' : 'Tap a piece to jump over'}
            </Text>
          )}
          {pendingCast && (
            <Pressable onPress={() => setPendingCast(null)} style={styles.spellCancelButton} accessibilityRole="button" accessibilityLabel="Cancel pending spell cast">
              <Text style={styles.spellButtonText}>
                ✕ {pendingCast.type === 'freeze' ? `Freeze @ ${pendingCast.center}` : `Jump @ ${pendingCast.square}`}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* The shared full-screen picker: a tap anywhere outside the four buttons cancels (see PromotionPicker). */}
      <PromotionPicker
        visible={pendingPromotion !== null}
        choices={getPromotionChoices(giveaway, knightmate, capablanca !== undefined)}
        buttonSize={squareSize * 1.15}
        labelFor={(choice) => PROMOTION_LABELS[choice]}
        renderChoice={(choice) => <Piece piece={{ type: choice, color: pendingPromotion?.color ?? 'w' }} images={pieceTheme.images} size={squareSize * 1.15} knightmate={knightmate} />}
        onChoose={completePromotion}
        onCancel={cancelPromotion}
      />
    </>
  );
}

/** The Spell Chess Freeze/Jump row has a FIXED height and never wraps (the cast hint ellipsizes), so the layout around
 * the board is deterministic: GameScreenBody's compact spacing is sized against exactly this much extra chrome. */
const SPELL_BAR_MARGIN_TOP = 8;
const SPELL_BAR_HEIGHT = 32;

const styles = StyleSheet.create({
  border: {
    borderWidth: 2,
    borderColor: '#3a2618',
  },
  board: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    position: 'relative',
  },
  slidingPiece: {
    position: 'absolute',
    top: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  explosionCell: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  explosionFlash: {
    position: 'absolute',
    backgroundColor: 'rgba(255, 140, 0, 0.85)',
  },
  explosionGhost: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Fixed height and no wrapping, so it can never grow to a second line and push the bottom player row out of the
  // non-scrolling GameScreenBody. The hint text shrinks/ellipsizes instead (spellHint).
  spellBar: {
    marginTop: SPELL_BAR_MARGIN_TOP,
    height: SPELL_BAR_HEIGHT,
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 8,
  },
  spellButton: {
    backgroundColor: '#5c4a32',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  spellButtonActive: {
    backgroundColor: '#8a6d3b',
  },
  spellButtonDisabled: {
    opacity: 0.4,
  },
  spellCancelButton: {
    backgroundColor: '#7a2f2f',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  spellButtonText: {
    color: '#f4ecd8',
    fontSize: 13,
    fontWeight: '600',
  },
  spellHint: {
    flexShrink: 1,
    color: '#3a2618',
    fontSize: 12,
    fontStyle: 'italic',
  },
});

// Default (shallow) prop comparison is enough as long as every caller keeps fen/visibleSquares/
// lastMove/onMove/onPremove referentially stable across renders that don't actually change the
// position (see LocalGameScreen/BotGameScreen/OnlineGameScreen's memoized handleMove/
// handleQueuePremove) — without this, the once-a-second chess clock tick in those screens was
// forcing this whole board (64 Square children + piece images) to re-render from scratch on
// every tick regardless of whether the position had changed at all.
export default memo(ChessBoard);
