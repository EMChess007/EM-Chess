import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import { useSaveGameOnEnd } from '../api/useSaveGameOnEnd';
import EngineErrorRow from '../components/EngineErrorRow';
import { useEngineRetry } from '../logic/useEngineRetry';
import { appAlert } from '../components/AppAlert';
import CapturedPieces from '../components/CapturedPieces';
import ChessBoard from '../components/ChessBoard';
import type { CapablancaVariant } from '../logic/capablancaGame';
import CapablancaLocalGame from './CapablancaLocalGame';
import GameControlBar from '../components/GameControlBar';
import GameOptionsMenu from '../components/GameOptionsMenu';
import RacingKingsRulesSheet from '../components/RacingKingsRulesSheet';
import TorpedoRulesSheet from '../components/TorpedoRulesSheet';
import KnightmateRulesSheet from '../components/KnightmateRulesSheet';
import GameScreenBody from '../components/GameScreenBody';
import MoveListStrip from '../components/MoveListStrip';
import { useStableCallback } from '../components/useStableCallback';
import PostGameSummaryModal from '../components/PostGameSummaryModal';
import ScreenHeader from '../components/ScreenHeader';
import { getEngineRuntime } from '../engine/engineRegistry';
import StockfishBridge, { type StockfishBridgeHandle } from '../engine/StockfishBridge';
import { generateChess960Position } from '../logic/chess960';
import { ChessEngine } from '../logic/ChessEngine';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { DEFAULT_ENGINE_ID } from '../logic/engines';
import { buildGamePayload } from '../logic/gamePayload';
import { getGameOutcome } from '../logic/gameResult';
import { describeEndReason } from '../logic/gameOutcomeText';
import {
  getFogOfWarWinner,
  getVisibleSquares,
  logFogOfWarGameStart,
  logFogOfWarPly,
  useIncrementalFogRedaction,
} from '../logic/fogOfWar';
import { getAtomicWinner } from '../logic/atomic';
import MandatoryCaptureBanner from '../components/MandatoryCaptureBanner';
import { useCaptureNudge } from '../logic/useCaptureNudge';
import { isRepetitionDraw } from '../logic/repetitionHistory';
import { duckMoveNotation, getDuckChessWinner, hasNoDuckMoves } from '../logic/duckChess';
import { HORDE_START_FEN, getHordeWinner } from '../logic/horde';
import { RACING_KINGS_START_FEN, getRacingKingsOutcome } from '../logic/racingKings';
import { KNIGHTMATE_START_FEN } from '../logic/knightmate';
import { knightmateTimeoutOutcome } from '../logic/knightmateGame';
import { initialCrazyhouseState } from '../logic/crazyhouse';
import { latestPlyState, plyStateAtView } from '../logic/perPlyState';
import { getGiveawayMoves, getGiveawayWinner } from '../logic/giveaway';
import { castFreeze, castJump, afterSpellChessMove, getSpellChessWinner, initialSpellChessState, spellMoveNotation } from '../logic/spellChess';
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
import { getKingOfTheHillWinner } from '../logic/kingOfTheHill';
import { computeCapturedMaterial, materialValue } from '../logic/material';
import { playMoveSound } from '../logic/moveSounds';
import { lookupOpening } from '../logic/openings';
import { THREE_CHECK_TARGET, getThreeCheckCounts, getThreeCheckWinner } from '../logic/threeCheck';
import ClockText from '../components/ClockText';
import { uciMoveToSan } from '../logic/uciMove';
import { useChessClock } from '../logic/useChessClock';
import { START_FEN } from '../types/chess';
import type { Move, PieceColor } from '../types/chess';
import type { AnalyzeParams, GameHistoryEntry } from '../types/history';
import type { TimeControl } from '../types/timeControl';

interface LocalGameScreenProps {
  timeControl: TimeControl;
  chess960?: boolean;
  kingOfTheHill?: boolean;
  threeCheck?: boolean;
  setupChess?: boolean;
  fogOfWar?: boolean;
  /** Giveaway (Antichess) — see giveaway.ts. Mutually exclusive with every other variant. */
  giveaway?: boolean;
  /** Atomic chess — see atomic.ts. Mutually exclusive with every other variant. */
  atomic?: boolean;
  /** Duck Chess — see duckChess.ts. Mutually exclusive with every other variant. */
  duckChess?: boolean;
  /** Spell Chess — see spellChess.ts. Mutually exclusive with every other variant. */
  spellChess?: boolean;
  /** Horde — see horde.ts. Mutually exclusive with every other variant. */
  horde?: boolean;
  /** Racing Kings — see racingKings.ts. Mutually exclusive with every other variant. */
  racingKings?: boolean;
  /** Torpedo — see torpedo.ts: a pawn may always move one or two squares. Mutually exclusive with every other variant. */
  torpedo?: boolean;
  /** Knightmate — see knightmate.ts: the royal piece is a knight, the ordinary king a non-royal Commoner. Mutually exclusive with every other variant. */
  knightmate?: boolean;
  /** Crazyhouse — see crazyhouse.ts. Mutually exclusive with every other variant. */
  crazyhouse?: boolean;
  /** The merged starting position from the Setup Chess builder flow — used instead of
   * self-generating one when present (setupChess games always pass this). */
  initialFen?: string;
  /** "From Position" (command #50): ordinary chess rules played from `initialFen` (any legal position, already validated for play). Not a
   * variant - no flag above may be set with it. Only differs from a classical game in the header label and in having no opening name (the
   * opening book is keyed on the standard start). */
  fromPosition?: boolean;
  /** Capablanca (10 x 8) or Capablanca Random: the game is played by CapablancaLocalGame (its own engine and board geometry). Mutually exclusive with every other variant. */
  capablanca?: CapablancaVariant;
  /** Capablanca Random only: the seed of the first game's setup (tests); absent = random. */
  capablancaSeed?: number;
  authToken: string | null;
  onExit: () => void;
  onAnalyze: (params: AnalyzeParams) => void;
}

/** A Capablanca game has its own 10 x 8 engine and state (CapablancaLocalGame); every 8 x 8 variant is the chess.js-based game below. One screen for Local either way. */
export default function LocalGameScreen(props: LocalGameScreenProps) {
  if (props.capablanca) return <CapablancaLocalGame variant={props.capablanca} timeControl={props.timeControl} seed={props.capablancaSeed} initialFen={props.initialFen} authToken={props.authToken} onExit={props.onExit} />;
  return <EightByEightLocalGame {...props} />;
}

function EightByEightLocalGame({
  timeControl,
  chess960 = false,
  kingOfTheHill = false,
  threeCheck = false,
  setupChess = false,
  fogOfWar = false,
  giveaway = false,
  atomic = false,
  duckChess = false,
  spellChess = false,
  horde = false,
  racingKings = false,
  torpedo = false,
  knightmate = false,
  crazyhouse = false,
  initialFen: initialFenProp,
  fromPosition = false,
  authToken,
  onExit,
  onAnalyze,
}: LocalGameScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [initialFen, setInitialFen] = useState(() => initialFenProp ?? (knightmate ? KNIGHTMATE_START_FEN : racingKings ? RACING_KINGS_START_FEN : horde ? HORDE_START_FEN : chess960 ? generateChess960Position() : START_FEN));
  const [fen, setFen] = useState(initialFen);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [history, setHistory] = useState<GameHistoryEntry[]>([]);
  const [resetCount, setResetCount] = useState(0);
  const [openingName, setOpeningName] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [resignedBy, setResignedBy] = useState<PieceColor | null>(null);
  const [drawAgreed, setDrawAgreed] = useState(false);
  const [hintText, setHintText] = useState<string | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [hintActive, setHintActive] = useState(false);
  const hintRetry = useEngineRetry(false);
  const [hintRequestKey, setHintRequestKey] = useState(0);
  const [viewIndex, setViewIndex] = useState<number | null>(null); // null = live position
  const [fogOfWarWinner, setFogOfWarWinner] = useState<PieceColor | null>(null);
  // True right after a move, before the next player has confirmed they're looking at the device
  // — hides the board/controls behind a "pass the device" interstitial (see the render below) so
  // the mover never keeps seeing their own just-played position once it's no longer their turn.
  // Starts false: White is assumed to already be holding the device at the start of the game.
  const [awaitingPass, setAwaitingPass] = useState(false);

  // A scratch engine used only for on-demand hints — unlike BotGameScreen, a local 2-player game
  // has no engine wired in already, so this mounts its own (the strongest available one, same as
  // Analysis) lazily on the first hint request rather than paying WASM-load cost upfront for
  // players who never use it.
  const hintRuntime = useMemo(() => getEngineRuntime(DEFAULT_ENGINE_ID), []);
  const hintBridgeRef = useRef<StockfishBridgeHandle>(null);
  const handleHintBridgeRef = useCallback(
    (handle: StockfishBridgeHandle | null) => {
      hintBridgeRef.current = handle;
      hintRuntime.engine.attachBridge(handle);
    },
    [hintRuntime]
  );
  const handleHintBridgeLine = useCallback((line: string) => hintRuntime.engine.handleLine(line), [hintRuntime]);

  useEffect(() => {
    if (!hintActive || hintRequestKey === 0) return;
    let cancelled = false;
    (async () => {
      try {
        await hintRuntime.engine.initEngine();
        hintRuntime.engine.setPosition(fen);
        const uci = await hintRuntime.engine.getBestMove({ movetimeMs: 800 });
        if (cancelled) return;
        setHintText(uciMoveToSan(uci, fen, { chess960, initialFen }));
      } catch (err) {
        if (!cancelled) {
          setHintText(null);
          hintRetry.fail(err, 'Hint');
        }
      } finally {
        if (!cancelled) setHintLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hintRequestKey]);

  // Opening names don't apply to Chess960 or Setup Chess (a shuffled or custom-built starting
  // position makes the whole concept meaningless), and only ever *upgrade* to a deeper/more
  // specific name — the book doesn't have an entry for every single ply, so a miss here just
  // means "no new checkpoint yet", not "left the book"; once a played move truly can't lead to
  // any further named position, no later position will match either, so this naturally stops
  // updating on its own.
  useEffect(() => {
    if (chess960 || setupChess || fromPosition || fogOfWar || giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse) return;
    const match = lookupOpening(fen);
    if (match) setOpeningName(match.name);
  }, [fen, chess960, setupChess, fromPosition, fogOfWar, giveaway, atomic, duckChess, spellChess, horde, racingKings, knightmate, crazyhouse]);

  // skipValidation: once a Fog of War game ends via king capture, `fen` genuinely has no king
  // for the losing side — see ChessEngine's own doc comment on the option (this is the exact
  // crash category already found/fixed in cloneWithTurn, caught again here by a systematic grep).
  // Giveaway: same reason (a captured king is just a missing piece) plus its own move generation.
  // Duck Chess (see duckChess.ts): the duck's square is NOT in the FEN, so it is derived from the history — the
  // last turn's duck — which also makes Undo restore it for free (a turn is one history entry: move + duck).
  const duckSquare = useMemo(() => (duckChess && history.length > 0 ? history[history.length - 1].duckSquare ?? null : null), [duckChess, history]);
  const [placingDuck, setPlacingDuck] = useState(false);
  // Spell Chess (see spellChess.ts): the charges/cooldowns/pending freeze+jump carried per ply, same
  // shape as duckSquare above — the previous entry's spellState, or the fresh initial state before
  // White's first move. Only skipValidation is actually needed on THIS screen's own `engine` (used
  // below only for getTurn/getStatus/isGameOver, none of which read the spellChess flag at all — the
  // frozenSquares/jumpSquare options only matter for move GENERATION, which ChessBoard does on its own
  // scratch engine); a Jump-captured king leaves a kingless fen the same way Duck Chess/Fog of
  // War/Giveaway already do here.
  const spellState = useMemo(
    () => (spellChess ? history[history.length - 1]?.spellState ?? initialSpellChessState() : initialSpellChessState()),
    [spellChess, history]
  );
  // Crazyhouse (see crazyhouse.ts): the reserves and promoted squares are NOT in the FEN, so — like duckSquare — they are
  // the last ply's state (or the empty start), which also makes Undo restore them for free.
  const crazyhouseState = useMemo(() => latestPlyState(history, (h) => h.crazyhouse, initialCrazyhouseState()), [history]);
  const engine = useMemo(
    () => new ChessEngine(fen, { chess960, initialFen, skipValidation: fogOfWar || giveaway || duckChess || spellChess || horde, giveaway, atomic, duckChess, duckSquare, horde, racingKings, torpedo, knightmate, crazyhouse, crazyhouseState }),
    [fen, chess960, initialFen, fogOfWar, giveaway, atomic, duckChess, duckSquare, spellChess, horde, racingKings, torpedo, knightmate, crazyhouse, crazyhouseState]
  );
  const turn = engine.getTurn();
  // Atomic: the engine answers check/mate/stalemate/50-move/insufficient material from atomic.ts. A king
  // blown up is the one end that is not a status (atomicWinner); threefold repetition is derived from
  // the history's FENs (the engine is rebuilt from FEN every render, so it can never see repetitions),
  // which also keeps it right after Undo.
  const atomicWinner = useMemo(() => (atomic ? getAtomicWinner(engine) : null), [atomic, engine]);
  // Threefold repetition, in EVERY mode (repetition.ts / repetitionHistory.ts): derived from the history, so it survives the per-render
  // FEN rebuild and is right after Undo. Fog of War counts the TRUE position (this screen holds the whole board).
  const repetitionDraw = useMemo(
    () => isRepetitionDraw(initialFen, history, { threeCheck, crazyhouse, duckChess, spellChess }),
    [initialFen, history, threeCheck, crazyhouse, duckChess, spellChess]
  );
  // Duck Chess has no check/checkmate/stalemate: the only decisive result is a king capture (read off the last
  // turn, so it is right after Undo), and a side to move with no regular move at all is a blockade — a draw.
  const duckWinner = useMemo(
    () => (duckChess && history.length > 0 ? getDuckChessWinner(history[history.length - 1].move, (history.length - 1) % 2 === 0 ? 'w' : 'b') : null),
    [duckChess, history]
  );
  const duckBlockade = useMemo(() => duckChess && duckWinner === null && history.length > 0 && hasNoDuckMoves(engine), [duckChess, duckWinner, history.length, engine]);
  // Spell Chess has normal checkmate/stalemate/draw PLUS one extra win path: capturing the enemy king
  // outright via a Jump-augmented move (see spellChess.ts). Read off the last turn, so it's right after
  // Undo too, mirroring duckWinner above exactly.
  const spellChessWinner = useMemo(
    () => (spellChess && history.length > 0 ? getSpellChessWinner(history[history.length - 1].move, (history.length - 1) % 2 === 0 ? 'w' : 'b') : null),
    [spellChess, history]
  );
  // Explicit short-circuit, not relying on chess.js's own behavior on the kingless fen a Jump-king-
  // capture leaves behind — empirically, chess.js's isStalemate()/isDraw() both return true there (no
  // legal moves for a side with no king, but also no checkmate/check), which would otherwise report
  // this decisive win as a draw. 'playing' is a safe placeholder: nothing below reads chessStatus as a
  // win condition for Spell Chess (spellChessWinner is checked directly instead, same as
  // duckWinner/atomicWinner are) — it only needs to not be 'checkmate'/'stalemate'/'draw'/'check'.
  // Horde: Black wins the instant White has nothing left (horde.ts), read off the position so it is right after Undo.
  const hordeWinner = useMemo(() => (horde ? getHordeWinner(engine) : null), [horde, engine]);
  // Racing Kings: a king on rank 8 (or White's there and Black cannot follow) ends the game, read off the position (right after Undo too).
  const racingKingsOutcome = useMemo(() => (racingKings ? getRacingKingsOutcome(engine) : null), [racingKings, engine]);
  const chessStatus = duckChess
    ? (duckBlockade ? 'draw' : 'playing')
    : spellChess && spellChessWinner
      ? 'playing'
      : horde && hordeWinner
        ? 'playing' // chess.js calls "White has nothing left" stalemate; hordeWinner decides it (see gameResult.ts)
        : engine.getStatus();
  // Chess.js has no idea this rule exists — checked independently, only when actually playing
  // this variant (see kingOfTheHill.ts).
  const kingOfTheHillWinner = kingOfTheHill ? getKingOfTheHillWinner(engine) : null;
  // Derived from `history` (see threeCheck.ts) rather than separately tracked state, so it's
  // automatically correct after Undo too.
  const historyMoves = useMemo(() => history.map((h) => h.move), [history]);
  const threeCheckWinner = threeCheck ? getThreeCheckWinner(historyMoves) : null;
  const checkCounts = threeCheck ? getThreeCheckCounts(historyMoves) : null;

  // Fog of War has no checkmate/stalemate/draw concept at all — king capture (fogOfWarWinner,
  // set from handleMove below) is the only way such a game ends, so chess.js's own isGameOver()
  // is ignored entirely here: moves go through movePseudoLegal (see ChessBoard), which can
  // perfectly well reach a position that LOOKS like checkmate/stalemate to chess.js without
  // anyone's king ever having been captured, and that must NOT stop the game.
  // Giveaway likewise has no checkmate/stalemate/draw — whoever is to move with no legal move WINS
  // (see giveaway.ts). Derived from the position, not stored, so it is automatically right after Undo.
  const giveawayWinner = useMemo(() => (giveaway ? getGiveawayWinner(engine) : null), [giveaway, engine]);
  // Whether the side to move must capture this turn — surfaced in the status line so a player who
  // finds only one piece movable understands why.
  const mustCapture = useMemo(() => giveaway && !giveawayWinner && getGiveawayMoves(engine).some((m) => m.captured), [giveaway, giveawayWinner, engine]);
  // The "A capture is mandatory" message after a tap on a piece that cannot move (see MandatoryCaptureBanner).
  const { nudged: captureNudged, nudge: nudgeCapture } = useCaptureNudge();
  const engineGameOverByRules = duckChess
    ? duckWinner !== null || duckBlockade
    : giveaway
      ? giveawayWinner !== null
      : fogOfWar
        ? false
        : spellChess
          ? spellChessWinner !== null || engine.isGameOver()
          : engine.isGameOver();
  const engineGameOver = engineGameOverByRules || repetitionDraw || racingKingsOutcome !== null;
  const clock = useChessClock(timeControl, turn, engineGameOver);
  // Knightmate's one clock exception: a flag fall against an opponent with only a royal knight is a draw (knightmateGame.ts); every other mode just uses the clock's winner.
  const timeoutOutcome = useMemo(
    () => (knightmate ? knightmateTimeoutOutcome(engine.getFen(), clock.timeoutWinner) : { timeoutDraw: false, timeoutWinner: clock.timeoutWinner }),
    [knightmate, engine, clock.timeoutWinner]
  );
  const gameOver =
    engineGameOver ||
    clock.timeoutWinner !== null ||
    resignedBy !== null ||
    drawAgreed ||
    kingOfTheHillWinner !== null ||
    threeCheckWinner !== null ||
    fogOfWarWinner !== null;

  // Fog of War only — the squares visible to whoever currently holds the device (the side to
  // move; see awaitingPass above for why that's always who's actually looking). Memoized on
  // [engine, turn] — without this, both this and fogRedactedHistory below were recomputing (the
  // history one replaying the ENTIRE game from scratch via chess.js move generation) on EVERY
  // render, not just after a move — the chess clock alone re-renders this screen every second,
  // so the cost was being repaid dozens of times per actual move, worse ever move the game went
  // on; this is what was causing both the reported lag and the fog appearing to fall behind.
  const visibleSquares = useMemo(() => (fogOfWar ? getVisibleSquares(engine, turn) : undefined), [fogOfWar, engine, turn]);
  // Incremental, not a full replay-from-scratch per render — see useIncrementalFogRedaction's own
  // doc comment (and this session's profiling: a full replay cost ~230ms by move 40, run
  // synchronously inside the very render handleMove triggers). Tracks both colors so the device
  // alternating hands every ply (see awaitingPass above) doesn't throw the cache away each time.
  const fogRedactedByColor = useIncrementalFogRedaction(fogOfWar, initialFen, history, engine);
  const fogRedactedHistory = fogOfWar ? fogRedactedByColor[turn] : null;
  const lastMoveRevealed = !fogOfWar || (fogRedactedHistory?.[fogRedactedHistory.length - 1]?.revealed ?? true);

  // Fog of War only — see BotGameScreen's identical pair of effects/logFogOfWarGameStart's and
  // logFogOfWarPly's own doc comments (diagnosticLog.ts, reachable via More > Diagnostics): never
  // shown in gameplay UI. Logs BOTH seats' perspectives every ply (not just "the current turn"),
  // since Local is hotseat — either side might be the one who later spots something that looks
  // wrong, long after it was actually their turn to look.
  useEffect(() => {
    if (!fogOfWar) return;
    logFogOfWarGameStart('LocalGame', initialFen, chess960);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fogOfWar, resetCount]);

  useEffect(() => {
    if (!fogOfWar || history.length === 0) return;
    const entry = history[history.length - 1];
    const mover: PieceColor = (history.length - 1) % 2 === 0 ? 'w' : 'b';
    logFogOfWarPly({
      ply: history.length,
      mover,
      san: entry.move.san,
      to: entry.move.to,
      perspectives: (['w', 'b'] as const).map((color) => ({
        label: `visibleTo(${color})`,
        revealed: fogRedactedByColor[color][fogRedactedByColor[color].length - 1]?.revealed ?? false,
        visible: getVisibleSquares(engine, color),
      })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fogOfWar, history.length]);

  // See BotGameScreen's identical effect — fires once per game, resetting when gameOver next
  // goes back to false (the next "New Game").
  const gameEndHapticFired = useRef(false);
  useEffect(() => {
    if (gameOver && !gameEndHapticFired.current) {
      gameEndHapticFired.current = true;
      triggerGameEndHaptics();
    } else if (!gameOver) {
      gameEndHapticFired.current = false;
    }
  }, [gameOver]);

  const savePayload = useMemo(
    () =>
      buildGamePayload({
        chessStatus,
        turn,
        timeoutWinner: timeoutOutcome.timeoutWinner,
        timeoutDraw: timeoutOutcome.timeoutDraw,
        knightmate,
        resignedBy,
        drawnByAgreement: drawAgreed,
        kingOfTheHillWinner,
        threeCheckWinner,
        fogOfWarWinner,
        giveawayWinner,
        giveaway,
        atomicWinner,
        atomic,
        duckChessWinner: duckWinner,
        duckChess,
        spellChessWinner,
        spellChess,
        hordeWinner,
        horde,
        racingKingsOutcome,
        racingKings,
        torpedo,
        crazyhouse,
        repetitionDraw,
        history,
        initialFen,
        chess960,
        timeControl,
        opponentType: 'human',
        opponentElo: null,
      }),
    [
      chessStatus,
      turn,
      timeoutOutcome,
      knightmate,
      resignedBy,
      drawAgreed,
      kingOfTheHillWinner,
      threeCheckWinner,
      fogOfWarWinner,
      giveawayWinner,
      giveaway,
      atomicWinner,
      atomic,
      duckWinner,
      duckChess,
      spellChessWinner,
      spellChess,
      hordeWinner,
      horde,
      racingKingsOutcome,
      racingKings,
      torpedo,
      crazyhouse,
      repetitionDraw,
      history,
      initialFen,
      chess960,
      timeControl,
    ]
  );
  useSaveGameOnEnd(authToken, resetCount, savePayload);

  const { whiteCaptured, blackCaptured } = useMemo(
    () => computeCapturedMaterial(history.map((h, i) => ({ captured: h.move.captured, exploded: h.move.exploded, moverColor: i % 2 === 0 ? 'w' : 'b' }))),
    [history]
  );
  const materialDiff = materialValue(whiteCaptured) - materialValue(blackCaptured);

  const turnLabel = turn === 'w' ? 'White' : 'Black';
  const winnerLabel = turn === 'w' ? 'Black' : 'White';

  let statusText = `${turnLabel} to move`;
  // Fog of War never announces check/checkmate/stalemate/draw at all (rule: no such concept) —
  // chessStatus is still computed above (ChessBoard needs it for other things), just never
  // surfaced here in this mode.
  if (!fogOfWar && !giveaway && chessStatus === 'check') statusText = `${turnLabel} to move — Check!`;
  if (!fogOfWar && !giveaway && chessStatus === 'checkmate') statusText = `Checkmate! Winner: ${winnerLabel}`;
  if (!fogOfWar && !giveaway && chessStatus === 'stalemate') statusText = 'Draw (Stalemate)';
  if (!fogOfWar && !giveaway && chessStatus === 'draw') statusText = 'Draw';
  if (mustCapture) statusText = `${turnLabel} to move — must capture`;
  if (clock.timeoutWinner) statusText = `Win on time: ${clock.timeoutWinner === 'w' ? 'White' : 'Black'}`;
  if (timeoutOutcome.timeoutDraw) statusText = 'Draw — time ran out against a bare royal knight';
  if (resignedBy) statusText = `${resignedBy === 'w' ? 'White' : 'Black'} resigned — ${resignedBy === 'w' ? 'Black' : 'White'} wins`;
  if (drawAgreed) statusText = 'Draw by agreement';
  if (kingOfTheHillWinner) statusText = `${kingOfTheHillWinner === 'w' ? 'White' : 'Black'} wins by King of the Hill!`;
  if (threeCheckWinner) statusText = `${threeCheckWinner === 'w' ? 'White' : 'Black'} wins by Three-Check!`;
  if (fogOfWarWinner) statusText = `${fogOfWarWinner === 'w' ? 'White' : 'Black'} wins by capturing the king!`;
  if (giveawayWinner) statusText = `${giveawayWinner === 'w' ? 'White' : 'Black'} wins — no legal moves left!`;
  if (repetitionDraw) statusText = 'Draw by repetition';
  if (atomicWinner) statusText = `${atomicWinner === 'w' ? 'White' : 'Black'} wins by exploding the king!`;
  if (placingDuck && !duckWinner) statusText = `${turnLabel} — place the duck 🦆`;
  if (duckBlockade) statusText = 'Draw — no legal moves (blockaded by the duck)';
  if (duckWinner) statusText = `${duckWinner === 'w' ? 'White' : 'Black'} wins by capturing the king!`;
  if (spellChessWinner) statusText = `${spellChessWinner === 'w' ? 'White' : 'Black'} wins by capturing the king!`;
  if (hordeWinner) statusText = 'Black wins — the horde is destroyed!';
  if (racingKingsOutcome === 'draw') statusText = 'Draw — both kings reached the 8th rank';
  else if (racingKingsOutcome) statusText = `${racingKingsOutcome === 'w' ? 'White' : 'Black'} wins — king on the 8th rank!`;

  // No personal point of view here (two players share one device) — matches the plain
  // White/Black wording `statusText` above already uses.
  const outcome = getGameOutcome(
    chessStatus,
    turn,
    timeoutOutcome.timeoutWinner,
    resignedBy,
    drawAgreed,
    kingOfTheHillWinner,
    threeCheckWinner,
    fogOfWarWinner,
    giveawayWinner,
    atomicWinner,
    duckWinner,
    spellChessWinner,
    hordeWinner,
    repetitionDraw,
    racingKingsOutcome,
    timeoutOutcome.timeoutDraw
  );
  const summaryTitle = !outcome.over ? '' : outcome.result === '1/2-1/2' ? 'Draw' : outcome.result === '1-0' ? 'White Won' : 'Black Won';
  const summarySubtitle = outcome.over ? describeEndReason(outcome.reason) : '';

  // Memoized — passed straight through to ChessBoard (now React.memo'd), so a reference that
  // changes every render (as a plain inline function would) would force the whole board to
  // re-render on every clock tick regardless of whether the position actually changed.
  const handleMove = useCallback(
    (move: Move, newFen: string) => {
      if (viewIndex !== null) return;
      clock.applyIncrement(turn);
      playMoveSound(move);
      triggerMoveHaptics(move);
      // Spell Chess: a cast (if any) is applied first — spending the charge/starting the cooldown and
      // arming pendingFreeze/pendingJump — THEN afterSpellChessMove advances cooldowns/expires whatever
      // was still pending from an earlier turn, exactly once per ply either way (even a turn with no
      // cast still ticks cooldowns down).
      const spellStateAfter = spellChess
        ? afterSpellChessMove(
            move.spell
              ? move.spell.type === 'freeze'
                ? castFreeze(spellState, turn, move.spell.center)
                : castJump(spellState, turn, move.spell.square)
              : spellState,
            turn
          )
        : spellState;
      // Duck Chess: one history entry is one TURN (move + duck); a king capture ends the game with no duck move.
      setHistory((h) => [
        ...h,
        {
          move,
          fenBefore: fen,
          fenAfter: newFen,
          ...(duckChess ? { duckSquare: move.duck ?? duckSquare } : {}),
          ...(spellChess ? { spellState: spellStateAfter } : {}),
          ...(crazyhouse ? { crazyhouse: move.crazyhouse ?? crazyhouseState } : {}),
        },
      ]);
      setLastMove(move);
      setFen(newFen);
      setHintText(null);
      if (fogOfWar) {
        const winner = getFogOfWarWinner(move, turn);
        if (winner) setFogOfWarWinner(winner);
        else setAwaitingPass(true);
      }
    },
    [viewIndex, clock.applyIncrement, turn, fen, fogOfWar, duckChess, duckSquare, spellChess, spellState, crazyhouse, crazyhouseState]
  );

  const handleReset = () => {
    const nextInitialFen = initialFenProp ?? (knightmate ? KNIGHTMATE_START_FEN : racingKings ? RACING_KINGS_START_FEN : horde ? HORDE_START_FEN : chess960 ? generateChess960Position() : START_FEN);
    setInitialFen(nextInitialFen);
    setFen(nextInitialFen);
    setLastMove(null);
    setHistory([]);
    setResetCount((c) => c + 1);
    setOpeningName(null);
    setResignedBy(null);
    setDrawAgreed(false);
    setHintText(null);
    setShowOptions(false);
    setViewIndex(null);
    setFogOfWarWinner(null);
    setAwaitingPass(false);
    clock.reset();
  };

  const handleResign = () => {
    if (gameOver || awaitingPass) return;
    setShowOptions(false);
    appAlert(`${turnLabel} resigns?`, 'This ends the game as a loss.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Resign', style: 'destructive', onPress: () => setResignedBy(turn) },
    ]);
  };

  // A hotseat "draw by agreement" doesn't need any handshake — both players are looking at the
  // same screen, so a single confirmation (asked from whoever taps the button) stands in for
  // both sides agreeing, the same way OnlineGameScreen's draw offer needs the other side's
  // explicit accept but there's no "other side" to ask here.
  const handleDrawOffer = () => {
    if (gameOver || awaitingPass) return;
    setShowOptions(false);
    appAlert('Draw by agreement?', 'Both players agree to end the game as a draw.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Agree to Draw', onPress: () => setDrawAgreed(true) },
    ]);
  };

  const handleUndo = () => {
    if (gameOver || history.length === 0 || isReviewing || awaitingPass) return;
    const previous = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFen(previous.fenBefore);
    setLastMove(history.length >= 2 ? history[history.length - 2].move : null);
    setOpeningName(null);
    setHintText(null);
  };

  // Hints read the true, full position via the local hint engine — handing the player a hint
  // computed from information Fog of War says they shouldn't have yet would be a straightforward
  // way around the entire variant, so this is disabled outright rather than merely hidden.
  const handleHintPress = () => {
    if (gameOver || hintLoading || isReviewing || fogOfWar || giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse) return;
    setHintText(null);
    hintRetry.clearError();
    setHintLoading(true);
    setHintActive(true);
    setHintRequestKey((k) => k + 1);
  };

  // "Retry" under a failed hint: a fresh bridge, then the hint is asked again.
  const handleHintRetry = () => {
    hintRetry.retry();
    setHintLoading(true);
    setHintRequestKey((k) => k + 1);
  };

  // Back/forward-style review purely for local display — tapping a move in the strip never
  // touches `fen`/`history` (the live game), it only changes which position is shown. Tapping
  // the most recent move (or any move once it's the newest) snaps back to live, mirroring
  // OnlineGameScreen's identical Forward-to-live behavior.
  const positions = useMemo(() => [initialFen, ...history.map((h) => h.fenAfter)], [initialFen, history]);
  const isReviewing = viewIndex !== null;
  const displayFen = isReviewing ? positions[viewIndex as number] : fen;
  const selectedMoveIndex = isReviewing ? (viewIndex as number) - 1 : history.length - 1;
  const displayLastMove = selectedMoveIndex >= 0 ? history[selectedMoveIndex].move : null;

  // Disabled entirely in Fog of War — scrubbing back would show `positions`' real, unredacted
  // fenAfter snapshots, which would hand either player the exact true position at any past point
  // in the game, defeating the whole variant.
  const selectMove = useStableCallback((index: number) => handleSelectMove(index)); // (one identity for the memoized move list: command #33)
  const handleSelectMove = (index: number) => {
    if (fogOfWar) return;
    const next = index + 1;
    setViewIndex(next >= positions.length - 1 ? null : next);
  };

  // Fog of War move-list/footer text — redacted per the CURRENT device-holder's own visibility
  // (see fogRedactedHistory above); "?" stands in for a move they never actually witnessed.
  const fogMoveListMoves = fogRedactedHistory?.map((entry) => ({ san: entry.revealed ? entry.san : '?' })) ?? [];
  const lastMoveSanDisplay = lastMoveRevealed
    ? lastMove && duckChess
      ? duckMoveNotation(lastMove)
      : lastMove && spellChess
        ? spellMoveNotation(lastMove, lastMove.spell ?? null)
        : lastMove?.san
    : '???';
  // Duck Chess: where the duck stood in the position being DISPLAYED (position 0 = the start, with no duck yet).
  const displayDuck = duckChess ? (isReviewing ? (viewIndex === 0 ? null : history[(viewIndex as number) - 1]?.duckSquare ?? null) : duckSquare) : null;
  // Spell Chess: the state feeding ChessBoard's frozenSquares/jumpSquare for the position currently
  // being DISPLAYED (position 0 = the start, before any cast), mirroring displayDuck exactly.
  const displaySpellState = spellChess
    ? isReviewing
      ? viewIndex === 0
        ? initialSpellChessState()
        : history[(viewIndex as number) - 1]?.spellState ?? initialSpellChessState()
      : spellState
    : undefined;

  // Crazyhouse: the reserves/promoted squares of the position being DISPLAYED (live, or the one picked in the move strip).
  const displayCrazyhouse = crazyhouse ? plyStateAtView(history, viewIndex, (h) => h.crazyhouse, initialCrazyhouseState()) : undefined;

  // Flipping the board also swaps which player's clock/captured-pieces row sits on top vs
  // bottom, so each row always stays next to "its own" side of the board.
  const topColor: PieceColor = flipped ? 'w' : 'b';
  const bottomColor: PieceColor = flipped ? 'b' : 'w';
  const playerInfo = (color: PieceColor) => ({
    captured: color === 'w' ? whiteCaptured : blackCaptured,
    iconColor: (color === 'w' ? 'b' : 'w') as PieceColor,
    advantage: color === 'w' ? (materialDiff > 0 ? materialDiff : 0) : materialDiff < 0 ? -materialDiff : 0,
  });
  const top = playerInfo(topColor);
  const bottom = playerInfo(bottomColor);

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Chess — Local Game"
        subtitle={
          chess960
            ? 'Chess960'
            : kingOfTheHill
              ? 'King of the Hill'
              : threeCheck
                ? 'Three-Check'
                : setupChess
                  ? 'Setup Chess'
                  : fromPosition
                    ? 'From Position'
                  : fogOfWar
                    ? 'Fog of War'
                    : giveaway
                      ? 'Giveaway'
                      : atomic
                        ? 'Atomic'
                        : duckChess
                          ? 'Duck Chess'
                          : spellChess
                            ? 'Spell Chess'
                            : horde
                              ? 'Horde'
                              : racingKings
                                ? 'Racing Kings'
                                : torpedo
                                ? 'Torpedo'
                                : knightmate
                                ? 'Knightmate'
                                : crazyhouse
                                ? 'Crazyhouse'
                                : undefined
        }
        onBack={onExit}
        backLabel="‹ Menu"
      />
      <MoveListStrip
        moves={
          fogOfWar
            ? fogMoveListMoves
            : history.map((h) => ({ san: duckChess ? duckMoveNotation(h.move) : spellChess ? spellMoveNotation(h.move, h.move.spell ?? null) : h.move.san }))
        }
        selectedIndex={selectedMoveIndex}
        autoScroll={!isReviewing}
        onSelectMove={selectMove}
      />
      <GameScreenBody
        compact={spellChess || crazyhouse}
        bottomBar={
          <>
            <View style={styles.controlsWrap}>
              <GameControlBar
                items={[
                  { key: 'options', label: 'Options', onPress: () => setShowOptions((v) => !v), active: showOptions },
                  { key: 'resign', label: 'Resign', onPress: handleResign, disabled: gameOver || awaitingPass },
                  { key: 'draw', label: 'Draw', onPress: handleDrawOffer, disabled: gameOver || awaitingPass },
                  { key: 'hint', label: 'Hint', onPress: handleHintPress, disabled: gameOver || hintLoading || isReviewing || fogOfWar || giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse },
                  {
                    key: 'undo',
                    label: 'Undo',
                    onPress: handleUndo,
                    disabled: gameOver || history.length === 0 || isReviewing || awaitingPass,
                  },
                ]}
              />
              <GameOptionsMenu
                visible={showOptions}
                items={[
                  { label: 'Flip Board', onPress: () => setFlipped((v) => !v) },
                  ...(racingKings || torpedo || knightmate ? [{ label: 'Rules', onPress: () => setRulesOpen(true) }] : []),
                ]}
              />
              {racingKings && <RacingKingsRulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} />}
              {torpedo && <TorpedoRulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} />}
              {knightmate && <KnightmateRulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} />}
            </View>

            <View style={styles.footer}>
              {lastMove && !awaitingPass && <Text style={styles.lastMove}>Last move: {lastMoveSanDisplay}</Text>}
              <View style={styles.footerButtons}>
                <Pressable style={styles.resetButton} onPress={handleReset}>
                  <Text style={styles.resetButtonText}>New Game</Text>
                </Pressable>
              </View>
            </View>
          </>
        }
      >
        <Text style={styles.timeControlLabel}>{timeControl.label}</Text>

        {fogOfWar && awaitingPass && !gameOver ? (
          <View style={styles.passContainer}>
            <Text style={styles.passTitle}>{turnLabel}'s turn</Text>
            <Text style={styles.passMessage}>Pass the device to {turnLabel}, then continue.</Text>
            <Pressable style={styles.continueButton} onPress={() => setAwaitingPass(false)}>
              <Text style={styles.continueButtonText}>{turnLabel} is ready — Continue</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {!gameOver &&
              (mustCapture && !isReviewing ? (
                <MandatoryCaptureBanner lead={`${turnLabel} to move`} nudged={captureNudged} />
              ) : (
                <Text style={styles.status}>{statusText}</Text>
              ))}
            {isReviewing && <Text style={styles.reviewingText}>Reviewing move history (not live)</Text>}

            {hintActive && (
              <StockfishBridge key={hintRetry.bridgeKey} ref={handleHintBridgeRef} onLine={handleHintBridgeLine} html={hintRuntime.buildHtml()} />
            )}

            <View style={styles.playerRow}>
              <ClockText
                store={clock.store}
                color={topColor}
                label={topColor === 'w' ? 'White' : 'Black'}
                showTime={clock.hasClock}
                suffix={checkCounts ? ` · Checks: ${checkCounts[topColor]}/${THREE_CHECK_TARGET}` : undefined}
                style={[styles.clock, turn === topColor && !gameOver && styles.clockActive]}
              />
              <CapturedPieces pieces={top.captured} color={top.iconColor} advantage={top.advantage} />
            </View>

            {!chess960 && !setupChess && !fromPosition && !fogOfWar && !giveaway && !atomic && !duckChess && !spellChess && !horde && !racingKings && !torpedo && !knightmate && !crazyhouse && openingName && <Text style={styles.openingName}>{openingName}</Text>}

            <ChessBoard
              key={resetCount}
              fen={displayFen}
              onMove={handleMove}
              disabled={gameOver || isReviewing}
              chess960={chess960}
              initialFen={initialFen}
              orientation={flipped ? 'b' : 'w'}
              lastMove={displayLastMove}
              enableAnnotations
              kingOfTheHill={kingOfTheHill}
              fogOfWar={fogOfWar}
              giveaway={giveaway}
              onMandatoryCaptureBlocked={nudgeCapture}
              atomic={atomic}
              duckChess={duckChess}
              duckSquare={displayDuck}
              onDuckPlacementChange={setPlacingDuck}
              spellChess={spellChess}
              horde={horde}
              racingKings={racingKings}
              torpedo={torpedo}
              knightmate={knightmate}
              crazyhouse={crazyhouse}
              crazyhouseState={displayCrazyhouse}
              spellState={displaySpellState}
              visibleSquares={visibleSquares}
            />

            <View style={styles.playerRow}>
              <ClockText
                store={clock.store}
                color={bottomColor}
                label={bottomColor === 'w' ? 'White' : 'Black'}
                showTime={clock.hasClock}
                suffix={checkCounts ? ` · Checks: ${checkCounts[bottomColor]}/${THREE_CHECK_TARGET}` : undefined}
                style={[styles.clock, turn === bottomColor && !gameOver && styles.clockActive]}
              />
              <CapturedPieces pieces={bottom.captured} color={bottom.iconColor} advantage={bottom.advantage} />
            </View>

            {hintLoading && <Text style={styles.hintText}>Thinking of a hint...</Text>}
            {!hintLoading && hintText && <Text style={styles.hintText}>Hint: {hintText}</Text>}
            {hintRetry.engineError && <EngineErrorRow message={hintRetry.engineError} onRetry={handleHintRetry} testIDPrefix="local-hint" />}
          </>
        )}
      </GameScreenBody>

      <PostGameSummaryModal
        visible={gameOver}
        title={summaryTitle}
        subtitle={summarySubtitle}
        initialFen={initialFen}
        chess960={chess960}
        fogOfWar={fogOfWar}
        giveaway={giveaway}
        atomic={atomic}
        duckChess={duckChess}
        spellChess={spellChess}
        horde={horde}
        racingKings={racingKings}
        torpedo={torpedo}
        knightmate={knightmate}
        crazyhouse={crazyhouse}
        history={history}
        players={[
          { label: 'White', color: 'w' },
          { label: 'Black', color: 'b' },
        ]}
        onGameReview={() => onAnalyze({ initialFen, chess960, fogOfWar, history })}
        onRematch={handleReset}
        onNewGame={onExit}
      />
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    passContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
      paddingVertical: 60,
      gap: 14,
    },
    passTitle: {
      fontSize: 22,
      fontWeight: '700',
      color: colors.text,
    },
    passMessage: {
      fontSize: 16,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    continueButton: {
      marginTop: 10,
      paddingVertical: 14,
      paddingHorizontal: 24,
      backgroundColor: colors.buttonBackground,
      borderRadius: 10,
    },
    continueButtonText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: '700',
    },
    timeControlLabel: {
      fontSize: 13,
      color: colors.textSecondary,
    },
    status: {
      fontSize: 16,
      color: colors.text,
    },
    openingName: {
      fontSize: 12,
      fontStyle: 'italic',
      color: colors.textSecondary,
      textAlign: 'center',
      maxWidth: 320,
    },
    reviewingText: {
      fontSize: 12,
      fontStyle: 'italic',
      color: colors.gold,
    },
    playerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    hintText: {
      fontSize: 13,
      fontStyle: 'italic',
      color: colors.accent,
    },
    controlsWrap: {
      alignItems: 'center',
      gap: 8,
    },
    clock: {
      fontSize: 20,
      fontVariant: ['tabular-nums'],
      color: colors.text,
      paddingVertical: 4,
      paddingHorizontal: 14,
      borderRadius: 6,
    },
    clockActive: {
      fontWeight: '700',
      color: '#fff',
      backgroundColor: colors.buttonBackground,
    },
    footer: {
      marginTop: 16,
      alignItems: 'center',
      gap: 8,
    },
    lastMove: {
      fontSize: 14,
      color: colors.textSecondary,
    },
    footerButtons: {
      flexDirection: 'row',
      gap: 10,
    },
    resetButton: {
      paddingVertical: 10,
      paddingHorizontal: 24,
      backgroundColor: colors.buttonBackground,
      borderRadius: 8,
    },
    resetButtonText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: '600',
    },
  });
}
