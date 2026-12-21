import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import { useSaveGameOnEnd } from '../api/useSaveGameOnEnd';
import { appAlert } from '../components/AppAlert';
import CapturedPieces from '../components/CapturedPieces';
import ChessBoard, { type PremoveIntent } from '../components/ChessBoard';
import GameControlBar from '../components/GameControlBar';
import GameOptionsMenu from '../components/GameOptionsMenu';
import RacingKingsRulesSheet from '../components/RacingKingsRulesSheet';
import TorpedoRulesSheet from '../components/TorpedoRulesSheet';
import KnightmateRulesSheet from '../components/KnightmateRulesSheet';
import GameScreenBody from '../components/GameScreenBody';
import { getE2ePerf } from '../components/devOverlayRegistry';
import MoveListStrip from '../components/MoveListStrip';
import { useStableCallback } from '../components/useStableCallback';
import PostGameSummaryModal from '../components/PostGameSummaryModal';
import ScreenHeader from '../components/ScreenHeader';
import EngineErrorRow from '../components/EngineErrorRow';
import { useEngineRetry } from '../logic/useEngineRetry';
import { getEngineRuntime } from '../engine/engineRegistry';
import StockfishBridge, { type StockfishBridgeHandle } from '../engine/StockfishBridge';
import { unlockAchievement } from '../logic/achievementStorage';
import type { CapablancaVariant } from '../logic/capablancaGame';
import CapablancaBotGame from './CapablancaBotGame';
import {
  chooseAtomicBotMove,
  chooseDuckBotMove,
  chooseFogOfWarExtraCastle,
  chooseGiveawayBotMove,
  chooseHordeBotMove,
  chooseRacingKingsBotMove,
  chooseTorpedoBotMove,
  chooseKnightmateBotMove,
  chooseCrazyhouseBotMove,
  chooseSpellChessBotCast,
  getBotThinkTimeMs,
  getSpellChessLegalMoves,
} from '../logic/bots';
import { logDiagnostic } from '../logic/diagnosticLog';
import { generateChess960Position } from '../logic/chess960';
import { ChessEngine } from '../logic/ChessEngine';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { getBotStrengthOptions, getEngineIdForElo, getEngineName } from '../logic/engines';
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
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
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
import { getKingOfTheHillWinner } from '../logic/kingOfTheHill';
import {
  activeJumpSquare,
  afterSpellChessMove,
  castFreeze,
  castJump,
  checkIsWaivedByFreeze,
  frozenSquaresFor,
  getSpellChessWinner,
  initialSpellChessState,
  spellMoveNotation,
} from '../logic/spellChess';
import { computeCapturedMaterial, materialValue } from '../logic/material';
import { playMoveSound } from '../logic/moveSounds';
import { lookupOpening } from '../logic/openings';
import { toRatingCategory } from '../logic/rating';
import { recordRatedGame } from '../logic/ratingStorage';
import { THREE_CHECK_TARGET, getThreeCheckCounts, getThreeCheckWinner } from '../logic/threeCheck';
import ClockText from '../components/ClockText';
import { parseUciMove, uciMoveToSan } from '../logic/uciMove';
import { useChessClock } from '../logic/useChessClock';
import { useTransientNotice } from '../logic/useTransientNotice';
import { START_FEN } from '../types/chess';
import type { ColorChoice, Move, PieceColor } from '../types/chess';
import type { BotPersonality } from '../types/bot';
import type { AnalyzeParams, GameHistoryEntry } from '../types/history';
import type { TimeControl } from '../types/timeControl';

interface BotGameScreenProps {
  bot: BotPersonality;
  timeControl: TimeControl;
  chess960?: boolean;
  kingOfTheHill?: boolean;
  threeCheck?: boolean;
  setupChess?: boolean;
  fogOfWar?: boolean;
  /** Giveaway (Antichess) — see giveaway.ts. Bots play it with chooseGiveawayBotMove, NOT Stockfish
   * (which knows nothing of mandatory captures). Mutually exclusive with every other variant. */
  giveaway?: boolean;
  /** Atomic chess — see atomic.ts. Bots play it with chooseAtomicBotMove (a shallow search over Atomic's
   * own legal moves), NOT Stockfish (which knows nothing of explosions). Mutually exclusive with every
   * other variant. */
  atomic?: boolean;
  /** Duck Chess — see duckChess.ts. Bots play it with chooseDuckBotMove (a regular move plus where to put the
   * duck), NOT Stockfish (which knows nothing of the duck). Mutually exclusive with every other variant. */
  duckChess?: boolean;
  /** Spell Chess — see spellChess.ts. The move itself is ordinary legal chess, so the bot still plays
   * it with real Stockfish — the spell-cast decision (if any) is chooseSpellChessBotCast's own
   * heuristic, layered on top before the move. Stockfish can still suggest a move that's illegal only
   * because of an active Freeze (it has no concept of the frozen zone); see the getSpellChessLegalMoves
   * fallback below for that one case. Mutually exclusive with every other variant. */
  spellChess?: boolean;
  /** Horde — see horde.ts (36 White pawns, no White king). Bots play it with chooseHordeBotMove, on either side, NOT
   * Stockfish (which cannot be given a position with no White king). Not rated: that bot is a heuristic, not an
   * ELO-calibrated engine. Mutually exclusive with every other variant. */
  horde?: boolean;
  /** Racing Kings — see racingKings.ts. Bots play it with chooseRacingKingsBotMove (no Stockfish: it would offer checking
   * moves, which are illegal here), on either side. Mutually exclusive with every other variant. */
  racingKings?: boolean;
  /** Torpedo — see torpedo.ts (a pawn may always move one or two squares). Bots play it with chooseTorpedoBotMove (no Stockfish: it
   * does not know the double step from any rank), on either side. No rating, no premoves. Mutually exclusive with every other variant. */
  torpedo?: boolean;
  /** Knightmate — see knightmate.ts: the royal piece is a knight, the ordinary king a non-royal Commoner. Bots play it with chooseKnightmateBotMove (no
   * Stockfish: it knows only the royal king). Unrated, no hints, no Game Review. Mutually exclusive with every other variant. */
  knightmate?: boolean;
  /** Crazyhouse — see crazyhouse.ts. Bots play it with chooseCrazyhouseBotMove (a move OR a drop), NOT Stockfish (no concept of
   * drops or a reserve). Not rated: a heuristic bot, not an ELO-calibrated engine. Mutually exclusive with every other variant. */
  crazyhouse?: boolean;
  /** The merged starting position from the Setup Chess builder flow — used instead of
   * self-generating one when present. `colorChoice` must already be the concrete color the human
   * built their army as (not 'random') when this is set, see BotSetupChessFlowScreen. */
  initialFen?: string;
  /** "From Position" (command #50): ordinary chess played from `initialFen` (any legal position, already validated for play); the Stockfish bot plays
   * it at every level. Not a variant - no flag above may be set with it. Unrated (the opening-strength calibration of a bot's ELO does not hold from an
   * arbitrary position) and no opening name. `colorChoice` may be 'random' here. */
  fromPosition?: boolean;
  colorChoice?: ColorChoice;
  /** Capablanca (10 x 8) or Capablanca Random: the game is played by CapablancaBotGame (its own engine, board geometry and bot, logic/capablancaBot.ts; no
   * Stockfish, which plays 8 x 8 only). Mutually exclusive with every other variant. */
  capablanca?: CapablancaVariant;
  authToken: string | null;
  onExit: () => void;
  onAnalyze: (params: AnalyzeParams) => void;
}

/** A Capablanca game has its own 10 x 8 engine, state and bot (CapablancaBotGame); every 8 x 8 variant is the game below. One screen for Bots either way. */
export default function BotGameScreen(props: BotGameScreenProps) {
  if (props.capablanca) {
    return <CapablancaBotGame variant={props.capablanca} bot={props.bot} timeControl={props.timeControl} colorChoice={props.colorChoice ?? 'random'} initialFen={props.initialFen} authToken={props.authToken} onExit={props.onExit} />;
  }
  return <EightByEightBotGame {...props} />;
}

function EightByEightBotGame({
  bot,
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
  colorChoice = 'random',
  authToken,
  onExit,
  onAnalyze,
}: BotGameScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  // Resolved once per screen mount (a fixed value for this game's whole lifetime, including any
  // "New Game" resets) — 'random' is a one-time coin flip made when the player enters the game,
  // not re-rolled on every render.
  const [userColor] = useState<PieceColor>(() =>
    colorChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : colorChoice
  );
  const botColor: PieceColor = userColor === 'w' ? 'b' : 'w';
  // Which engine plays this bot is decided automatically from its ELO (see getEngineIdForElo)
  // — not something the player picks — so weaker bots feel authentically weak (a genuinely
  // simpler classical engine) rather than a strong engine artificially dialed down. The one
  // exception is a synthetic "custom engine" bot card (see BotSelectScreen), which sets
  // `engineId` explicitly to override this.
  const engineId = useMemo(() => bot.engineId ?? getEngineIdForElo(bot.elo), [bot.engineId, bot.elo]);
  const [initialFen, setInitialFen] = useState(() => initialFenProp ?? (knightmate ? KNIGHTMATE_START_FEN : racingKings ? RACING_KINGS_START_FEN : horde ? HORDE_START_FEN : chess960 ? generateChess960Position() : START_FEN));
  const [fen, setFen] = useState(initialFen);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [history, setHistory] = useState<GameHistoryEntry[]>([]);
  const [botThinking, setBotThinking] = useState(false);
  // Engine watchdog (logic/useEngineRetry.ts, shared with the other engine screens): a bridge failure gets ONE
  // automatic retry on a freshly mounted bridge; a second failure shows the error with a Retry button.
  // `hintRetry` is the same for the Hint request (no automatic retry: the player just taps Retry).
  const botRetry = useEngineRetry();
  const hintRetry = useEngineRetry(false);
  const { engineError, retryNonce: engineRetryNonce } = botRetry;
  const bridgeKey = `${botRetry.bridgeKey}-${hintRetry.bridgeKey}`;
  const [resetCount, setResetCount] = useState(0);
  const [openingName, setOpeningName] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [resignedBy, setResignedBy] = useState<PieceColor | null>(null);
  const [hintText, setHintText] = useState<string | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [hintRequestKey, setHintRequestKey] = useState(0);
  const [viewIndex, setViewIndex] = useState<number | null>(null); // null = live position
  const [fogOfWarWinner, setFogOfWarWinner] = useState<PieceColor | null>(null);

  // See LocalGameScreen's identical effect for why a miss here doesn't clear the name — it only
  // ever upgrades to a deeper/more specific match as the game continues.
  useEffect(() => {
    if (chess960 || setupChess || fromPosition || fogOfWar || giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse) return;
    const match = lookupOpening(fen);
    if (match) setOpeningName(match.name);
  }, [fen, chess960, setupChess, fromPosition, fogOfWar, giveaway, atomic, duckChess, spellChess, horde, racingKings, crazyhouse]);

  // skipValidation: once a Fog of War game ends via king capture, `fen` genuinely has no king
  // for the losing side — see ChessEngine's own doc comment on the option (this is the exact
  // crash category already found/fixed in cloneWithTurn, caught again here by a systematic grep).
  // Duck Chess (see duckChess.ts): the duck's square is NOT in the FEN, so it is derived from the history — the
  // last turn's duck — which also makes Undo restore it for free (a turn is one history entry: move + duck).
  const duckSquare = useMemo(() => (duckChess && history.length > 0 ? history[history.length - 1].duckSquare ?? null : null), [duckChess, history]);
  const [placingDuck, setPlacingDuck] = useState(false);
  // Spell Chess (see spellChess.ts and LocalGameScreen's identical block for the full rationale): the
  // charges/cooldowns/pending freeze+jump carried per ply. This screen's own `engine` only needs
  // skipValidation fixed for it — frozenSquares/jumpSquare only matter for move GENERATION, done
  // separately below for the bot's own moveEngine (and by ChessBoard for the human's).
  const spellState = useMemo(
    () => (spellChess ? history[history.length - 1]?.spellState ?? initialSpellChessState() : initialSpellChessState()),
    [spellChess, history]
  );
  // Crazyhouse (see crazyhouse.ts): reserves and promoted squares are not in the FEN — the last ply's state (see LocalGameScreen).
  const crazyhouseState = useMemo(() => latestPlyState(history, (h) => h.crazyhouse, initialCrazyhouseState()), [history]);
  const engine = useMemo(
    () => new ChessEngine(fen, { chess960, initialFen, skipValidation: fogOfWar || giveaway || duckChess || spellChess || horde, giveaway, atomic, duckChess, duckSquare, horde, racingKings, torpedo, knightmate, crazyhouse, crazyhouseState }),
    [fen, chess960, initialFen, fogOfWar, giveaway, atomic, duckChess, duckSquare, spellChess, horde, racingKings, torpedo, knightmate, crazyhouse, crazyhouseState]
  );
  const turn = engine.getTurn();
  // Atomic: see LocalGameScreen's identical block — the engine answers status from atomic.ts, a blown-up
  // king is atomicWinner, and threefold repetition comes from the history's FENs.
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
  // Explicit short-circuit — see LocalGameScreen's identical block for why (chess.js's own
  // isStalemate()/isDraw() both return true on the kingless fen a Jump-king-capture leaves behind,
  // which would otherwise misreport this decisive win as a draw).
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

  // Fog of War has no checkmate/stalemate/draw concept — see LocalGameScreen's identical
  // engineGameOver for the full rationale (king capture, via fogOfWarWinner below, is the only
  // way such a game ends).
  // Giveaway: no checkmate/stalemate/draw either — whoever is to move with no legal move WINS (see
  // giveaway.ts). Derived from the position rather than stored, so it is right after Undo too.
  const giveawayWinner = useMemo(() => (giveaway ? getGiveawayWinner(engine) : null), [giveaway, engine]);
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
  // Auto-tick runs for whichever side's turn it is — including the bot's — so its clock counts
  // down live, second by second, in real wall-clock time while it "thinks" (the engine really
  // does take approximately thinkTimeMs to respond), exactly like the human side already did.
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
    kingOfTheHillWinner !== null ||
    threeCheckWinner !== null ||
    fogOfWarWinner !== null;

  // Fog of War only — the human always sees their own fog continuously (unlike Local's
  // alternating hotseat device-holder, there's exactly one person at this device, and the bot
  // has no "view" of its own — it always plays from the true `fen`, the deliberately accepted
  // asymmetry this mode is built around). Move-history/last-move redaction is from the human's
  // point of view too, for the same reason.
  const visibleSquares = useMemo(() => (fogOfWar ? getVisibleSquares(engine, userColor) : undefined), [fogOfWar, engine, userColor]);
  // Incremental, not a full replay-from-scratch per render/move — see useIncrementalFogRedaction's
  // own doc comment (and this session's profiling: a full replay cost ~230ms by move 40, run
  // synchronously inside the very render handleMove triggers).
  const fogRedactedByColor = useIncrementalFogRedaction(fogOfWar, initialFen, history, engine);
  const fogRedactedHistory = fogOfWar ? fogRedactedByColor[userColor] : null;
  const lastMoveRevealed = !fogOfWar || (fogRedactedHistory?.[fogRedactedHistory.length - 1]?.revealed ?? true);

  // Fog of War only — see logFogOfWarGameStart/logFogOfWarPly's own doc comments (diagnosticLog.ts,
  // reachable via More > Diagnostics): never shown in gameplay UI, purely so a player who spots a
  // move that looks wrong can copy out the exact sequence afterward instead of relying on memory.
  useEffect(() => {
    if (!fogOfWar) return;
    logFogOfWarGameStart('BotGame', initialFen, chess960);
    // Deliberately keyed on resetCount (a fresh game), not initialFen alone — a rematch can reuse
    // the identical initialFen (classical start) while still being a genuinely new game to log.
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
      perspectives: [
        {
          label: `visibleTo(${userColor}, you)`,
          revealed: fogRedactedByColor[userColor][fogRedactedByColor[userColor].length - 1]?.revealed ?? false,
          visible: getVisibleSquares(engine, userColor),
        },
        {
          label: `visibleTo(${botColor}, bot)`,
          revealed: fogRedactedByColor[botColor][fogRedactedByColor[botColor].length - 1]?.revealed ?? false,
          visible: getVisibleSquares(engine, botColor),
        },
      ],
    });
    // Keyed on history.length (fires exactly once per new ply) — engine/userColor/botColor are
    // read fresh from the closure at that moment, which is exactly when they're relevant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fogOfWar, history.length]);

  // Fires once per game (not once per re-render while gameOver stays true) — resets itself the
  // moment `gameOver` next goes back to false, i.e. on the next "New Game"/rematch.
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
        opponentType: 'bot',
        opponentElo: bot.elo,
      }),
    [
      chessStatus,
      turn,
      timeoutOutcome,
      knightmate,
      resignedBy,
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
      bot.elo,
    ]
  );
  useSaveGameOnEnd(authToken, resetCount, savePayload);

  // Resolves to the engine instance + bridge HTML for whichever UciChessEngine was picked in
  // BotSelectScreen — stable across this screen's lifetime since `engineId` is a prop set once
  // at game start, not something the player can change mid-game.
  const engineRuntime = useMemo(() => getEngineRuntime(engineId), [engineId]);

  const bridgeRef = useRef<StockfishBridgeHandle>(null);
  // Memoized so React doesn't treat this as a "new" ref callback on every re-render — a
  // changing ref identity forces a detach+reattach cycle each render, which was resetting the
  // engine's internal ready-state mid-flight (it re-renders often: clock ticks, bot-thinking
  // state, etc).
  const handleBridgeRef = useCallback(
    (handle: StockfishBridgeHandle | null) => {
      bridgeRef.current = handle;
      engineRuntime.engine.attachBridge(handle);
    },
    [engineRuntime]
  );
  const handleEngineLine = useCallback((line: string) => engineRuntime.engine.handleLine(line), [engineRuntime]);

  // Hint reuses the SAME engine instance/bridge already mounted for the bot's own moves — no
  // second scratch engine needed here (unlike LocalGameScreen, which has none wired in at all).
  // This is safe because Hint only ever runs on the user's turn while the bot-move effect below
  // only ever runs on the bot's turn, so the two never talk to the engine at the same time.
  useEffect(() => {
    if (hintRequestKey === 0) return;
    let cancelled = false;
    (async () => {
      try {
        await engineRuntime.engine.initEngine();
        engineRuntime.engine.setPosition(fen);
        const uci = await engineRuntime.engine.getBestMove({ ...getBotStrengthOptions(bot.elo), movetimeMs: 800 });
        if (cancelled) return;
        setHintText(uciMoveToSan(uci, fen, { chess960, initialFen }));
      } catch (err) {
        if (!cancelled) {
          setHintText(null);
          hintRetry.fail(err, `${getEngineName(engineId)} hint`);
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

  // Whenever it becomes the bot's turn, ask the engine for a move and play it automatically.
  useEffect(() => {
    if (turn !== botColor || gameOver) return;

    let cancelled = false;
    setBotThinking(true);
    botRetry.clearError();
    setHintText(null);

    (async () => {
      try {
        // Giveaway positions can legitimately lack a king (kings are capturable pieces there), so
        // this engine needs skipValidation too — the other variants never reach a kingless fen here.
        // Spell Chess: decide the cast (if any) BEFORE the move itself, mirroring ChessBoard's own
        // castMode-then-pendingCast ordering for the human — chooseSpellChessBotCast only ever looks
        // at the pre-move position/state. The move itself stays plain legal chess (Stockfish has no
        // concept of spells at all), so this is the one place spellChess affects move GENERATION for
        // the bot: frozenSquares (an earlier Freeze against the bot) always carries over from
        // spellState; jumpSquare is this cast's own square immediately if the bot just cast Jump (same
        // timing as the human's own cast — see spellChess.ts's own doc comment), else whatever's still
        // active from spellState.
        const spellCast = spellChess ? chooseSpellChessBotCast(engine, botColor, spellState, bot.elo) : null;
        const spellFrozenForBot = spellChess ? frozenSquaresFor(spellState, botColor) : [];
        const spellJumpForBot = spellChess ? (spellCast?.type === 'jump' ? spellCast.square : activeJumpSquare(spellState)) : null;
        const spellFreezeEscapeForBot =
          spellChess && spellCast?.type === 'freeze' ? checkIsWaivedByFreeze(engine, botColor, spellCast.squares) : false;
        const moveEngine = new ChessEngine(fen, {
          chess960,
          initialFen,
          skipValidation: giveaway || duckChess || spellChess || horde,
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
          frozenSquares: spellFrozenForBot,
          jumpSquare: spellJumpForBot,
          freezeEscapeActive: spellFreezeEscapeForBot,
        });
        let move: Move | null = null;

        // Giveaway: Stockfish is bypassed entirely (see chooseGiveawayBotMove) — a normal engine move
        // routinely breaks the mandatory-capture rule. A short, capped pause stands in for thinking
        // so replies don't land instantly, with the bot's clock ticking meanwhile like any other bot.
        if (giveaway) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: getGiveawayMoves(engine).length,
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseGiveawayBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Giveaway bot has no legal move');
          move = moveEngine.movePseudoLegal(choice.from, choice.to, choice.promotion);
          if (!move) throw new Error(`Invalid Giveaway move: ${choice.from}${choice.to}`);
        }

        // Duck Chess: Stockfish is bypassed too (see chooseDuckBotMove) — it has no concept of the duck, nor of a
        // game with no check where the king is simply captured. The bot picks a whole TURN: a regular move AND
        // where to put the duck, committed together as one history entry.
        let duckAfter: string | null = duckSquare;
        if (duckChess) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getPseudoLegalMoves(botColor).length,
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseDuckBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Duck Chess bot has no regular move');
          const played = moveEngine.movePseudoLegal(choice.move.from, choice.move.to, choice.move.promotion);
          if (!played) throw new Error(`Invalid Duck Chess move: ${choice.move.from}${choice.move.to}`);
          move = choice.duck ? { ...played, duck: choice.duck } : played;
          if (choice.duck) duckAfter = choice.duck;
        }

        // Atomic: Stockfish is bypassed entirely too (see chooseAtomicBotMove) — it has no concept of
        // explosions, so its moves are routinely illegal or suicidal here. The short capped pause stands in
        // for thinking, with the bot's clock ticking meanwhile like any other bot's.
        if (atomic) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getLegalMoveCount(),
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseAtomicBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Atomic bot has no legal move');
          move = moveEngine.move(choice.from, choice.to, choice.promotion);
          if (!move) throw new Error(`Invalid Atomic move: ${choice.from}${choice.to}`);
        }

        // Horde: Stockfish is bypassed too (see chooseHordeBotMove) — White has no king, so a UCI engine cannot be
        // given the position at all. The bot may be EITHER side (the horde or Black's army). Chess.js's own legality is
        // authoritative, so the chosen move is applied with the ordinary moveEngine.move (incl. the rank-1 double step).
        if (horde) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getLegalMoveCount(),
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseHordeBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Horde bot has no legal move');
          move = moveEngine.move(choice.from, choice.to, choice.promotion);
          if (!move) throw new Error(`Invalid Horde move: ${choice.from}${choice.to}`);
        }

        // Racing Kings: Stockfish is bypassed too (see chooseRacingKingsBotMove) — it would happily give check, which is illegal
        // here, and knows nothing of the rank-8 goal. Either side; chess.js's legality stays authoritative via moveEngine.move.
        if (racingKings) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getLegalMoveCount(),
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseRacingKingsBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Racing Kings bot has no legal move');
          move = moveEngine.move(choice.from, choice.to, choice.promotion);
          if (!move) throw new Error(`Invalid Racing Kings move: ${choice.from}${choice.to}`);
        }

        // Torpedo: Stockfish is bypassed too (see chooseTorpedoBotMove) — it does not know a pawn may step two squares from any
        // rank, so it would neither play those moves nor see the opponent's. Either side; moveEngine.move validates and applies.
        if (torpedo) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getLegalMoveCount(),
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseTorpedoBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Torpedo bot has no legal move');
          move = moveEngine.move(choice.from, choice.to, choice.promotion);
          if (!move) throw new Error(`Invalid Torpedo move: ${choice.from}${choice.to}`);
        }

        // Knightmate: Stockfish is bypassed too (see chooseKnightmateBotMove) — it knows only the royal KING, so it would hang the royal
        // knight and never see a mate against it. Either side; moveEngine.move validates and applies the legal move.
        if (knightmate) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getLegalMoveCount(),
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseKnightmateBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Knightmate bot has no legal move');
          move = moveEngine.move(choice.from, choice.to, choice.promotion);
          if (!move) throw new Error(`Invalid Knightmate move: ${choice.from}${choice.to}`);
        }

        // Crazyhouse: Stockfish is bypassed too (see chooseCrazyhouseBotMove) — it cannot read a reserve or play a drop. The bot
        // picks a whole turn, either an ordinary move or a drop; the engine's own move()/drop() validate and apply it.
        if (crazyhouse) {
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getLegalMoveCount(),
          });
          await new Promise((resolve) => setTimeout(resolve, Math.min(thinkTimeMs, 2500)));
          if (cancelled) return;
          const choice = chooseCrazyhouseBotMove(moveEngine, bot.elo);
          if (!choice) throw new Error('Crazyhouse bot has no legal turn');
          move =
            choice.type === 'drop'
              ? moveEngine.drop(choice.piece, choice.square)
              : moveEngine.move(choice.move.from, choice.move.to, choice.move.promotion);
          if (!move) throw new Error(`Invalid Crazyhouse turn: ${JSON.stringify(choice)}`);
        }

        // Fog of War only — Stockfish (like every standard UCI engine) can never suggest
        // capturing the enemy king itself: its own move generator assumes ordinary legal-chess
        // invariants, under which the enemy king is never actually sitting there capturable, so
        // that move type doesn't exist in its search at all. If the human just left their own
        // king exposed within the bot's reach, this is checked and taken directly — skipping the
        // engine entirely for this ply — since otherwise the bot would simply never notice.
        if (fogOfWar && !move) {
          const captureKing = engine.getPseudoLegalMoves(botColor).find((m) => m.captured === 'k');
          if (captureKing) {
            move = moveEngine.movePseudoLegal(captureKing.from, captureKing.to, captureKing.promotion);
          }
        }

        // Fog of War only — castling out of, through or into check is legal here (chess.com), which Stockfish (ordinary
        // rules) can never suggest; see chooseFogOfWarExtraCastle.
        if (fogOfWar && !move) {
          const castle = chooseFogOfWarExtraCastle(engine, botColor);
          if (castle) move = moveEngine.movePseudoLegal(castle.from, castle.to, castle.promotion);
        }

        if (!move) {
          await engineRuntime.engine.initEngine();
          engineRuntime.engine.setPosition(fen);

          // Same think-time logic for every bot personality/ELO and for both classical and
          // Chess960 — this is the only place BotGameScreen asks the engine for a move.
          const thinkTimeMs = getBotThinkTimeMs({
            timeControl,
            remainingSeconds: botColor === 'w' ? clock.whiteSeconds : clock.blackSeconds,
            legalMoveCount: engine.getLegalMoveCount(),
          });

          const thinkStartedAt = Date.now();
          // Command #67: large-perf's "bot did not answer in 30 s" (3 of the last 5 runs, the game NOT over, the bot to move) left only the finished thinks in this log. The START line
          // tells "the engine was asked and never answered" from "the engine was never asked"; the error and the cancel below close the other two ways out.
          logDiagnostic(`[Engine] ${getEngineName(engineId)} think start: requested=${thinkTimeMs}ms ply=${history.length + 1}`);
          const uciMove = await engineRuntime.engine.getBestMove({
            ...getBotStrengthOptions(bot.elo),
            movetimeMs: thinkTimeMs,
          });
          const actualThinkMs = Date.now() - thinkStartedAt;
          // Lightweight engine-timing diagnostic — requested movetime vs. actual wall-clock time
          // taken (a large gap would point at the WebView bridge, not the engine itself).
          logDiagnostic(`[Engine] ${getEngineName(engineId)} think: requested=${thinkTimeMs}ms actual=${actualThinkMs}ms -> ${uciMove}`);
          if (cancelled) {
            logDiagnostic(`[Engine] ${getEngineName(engineId)} think cancelled (the position changed or the screen closed) -> ${uciMove}`);
            return;
          }

          const parsed = parseUciMove(uciMove);
          if (!parsed) throw new Error(`Unrecognized move from engine: "${uciMove}"`);

          // Fog of War: movePseudoLegal uniformly (not just for the king-capture branch above) —
          // see ChessBoard's own fogOfWar doc comment; a move Stockfish suggests is always also
          // pseudo-legal, so this is a strict superset of what move() would have accepted anyway.
          move = fogOfWar
            ? moveEngine.movePseudoLegal(parsed.from, parsed.to, parsed.promotion)
            : moveEngine.move(parsed.from, parsed.to, parsed.promotion);

          // Spell Chess only: Stockfish has no concept of the frozen zone, so its suggested move can be
          // ordinary-legal chess yet still illegal here because its origin square is frozen (an earlier
          // Freeze cast against the bot). Rather than surface that as a crash, fall back to a random
          // still-legal move for this ply — see getSpellChessLegalMoves's own doc comment.
          if (!move && spellChess) {
            const fallbackMoves = getSpellChessLegalMoves(fen, botColor, {
              chess960,
              initialFen,
              frozenSquares: spellFrozenForBot,
              jumpSquare: spellJumpForBot,
              freezeEscapeActive: spellFreezeEscapeForBot,
            });
            if (fallbackMoves.length > 0) {
              const picked = fallbackMoves[Math.floor(Math.random() * fallbackMoves.length)];
              move = moveEngine.move(picked.from, picked.to, picked.promotion);
            }
          }

          if (!move) throw new Error(`Invalid move from engine: "${uciMove}"`);
        }
        if (cancelled) return;
        botRetry.succeeded();

        // Spell Chess: attach the cast (if any) to the move that actually landed, then advance
        // cooldowns/expire whatever was still pending — same castFreeze/castJump-then-
        // afterSpellChessMove ordering as handleMove above, just with the bot's own spellCast instead
        // of a human-committed move.spell.
        if (spellChess && spellCast) move = { ...move, spell: spellCast };
        const spellStateAfter = spellChess
          ? afterSpellChessMove(
              spellCast
                ? spellCast.type === 'freeze'
                  ? castFreeze(spellState, botColor, spellCast.center)
                  : castJump(spellState, botColor, spellCast.square)
                : spellState,
              botColor
            )
          : spellState;

        // The bot's clock was already ticking down live via auto-tick while it "thought" (see
        // the useChessClock call above) — only the post-move increment still needs applying here.
        clock.applyIncrement(botColor);
        playMoveSound(move);
        triggerMoveHaptics(move);
        getE2ePerf()?.start('botReply', 'board-2p'); // (end-to-end build only: the time from the engine's answer to the board showing it; src/dev/e2ePerf.ts)
        setHistory((h) => [
          ...h,
          {
            move,
            fenBefore: fen,
            fenAfter: moveEngine.getFen(),
            ...(duckChess ? { duckSquare: duckAfter } : {}),
            ...(spellChess ? { spellState: spellStateAfter } : {}),
            ...(crazyhouse ? { crazyhouse: move.crazyhouse ?? crazyhouseState } : {}),
          },
        ]);
        setLastMove(move);
        setFen(moveEngine.getFen());
        if (fogOfWar) {
          const winner = getFogOfWarWinner(move, botColor);
          if (winner) setFogOfWarWinner(winner);
        }
      } catch (err) {
        if (!cancelled) {
          console.log('[BotGame] engine error:', err instanceof Error ? err.message : String(err));
          logDiagnostic(`[Engine] ${getEngineName(engineId)} bot move error: ${err instanceof Error ? err.message : String(err)}`);
          botRetry.fail(err, getEngineName(engineId));
        }
      } finally {
        if (!cancelled) setBotThinking(false);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    })();

    return () => {
      cancelled = true;
    };
    // bot/timeControl/engineRuntime are stable for the lifetime of this screen; fen+gameOver are the real triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, gameOver, engineRetryNonce]);

  // "Retry" under the engine error: a fresh bridge and a full new retry budget.
  const handleEngineRetry = botRetry.retry;
  // "Retry" under a failed hint: a fresh bridge, then the hint is asked again.
  const handleHintRetry = () => {
    hintRetry.retry();
    setHintLoading(true);
    setHintRequestKey((k) => k + 1);
  };

  const { whiteCaptured, blackCaptured } = useMemo(
    () => computeCapturedMaterial(history.map((h, i) => ({ captured: h.move.captured, exploded: h.move.exploded, moverColor: i % 2 === 0 ? 'w' : 'b' }))),
    [history]
  );
  const materialDiff = materialValue(whiteCaptured) - materialValue(blackCaptured);

  // Tracks (without re-rendering) whether the user was ever down 3+ points of material at any
  // point this game, for the 'comeback_win' achievement — checked once the game actually ends,
  // in the rating-update effect below.
  const wasMaterialDownRef = useRef(false);
  useEffect(() => {
    const myAdvantage = userColor === 'w' ? materialDiff : -materialDiff;
    if (myAdvantage <= -3) wasMaterialDownRef.current = true;
  }, [materialDiff, userColor]);

  // Whether the side to move must capture this turn (Giveaway only) — surfaced in the status line so
  // a player who finds only some pieces movable understands why.
  const mustCapture = useMemo(
    () => giveaway && !giveawayWinner && getGiveawayMoves(engine).some((m) => m.captured),
    [giveaway, giveawayWinner, engine]
  );
  // The "A capture is mandatory" message after a tap on a piece that cannot move (see MandatoryCaptureBanner).
  const { nudged: captureNudged, nudge: nudgeCapture } = useCaptureNudge();
  const turnLabel = turn === userColor ? 'You' : bot.name;
  const winnerLabel = turn === userColor ? bot.name : 'You';

  let statusText = `Turn: ${turnLabel}`;
  // Fog of War never announces check/checkmate/stalemate/draw — see LocalGameScreen's identical
  // statusText for the full rationale.
  if (!fogOfWar && !giveaway && chessStatus === 'check') statusText = `Turn: ${turnLabel} — Check!`;
  if (!fogOfWar && !giveaway && chessStatus === 'checkmate') statusText = `Checkmate! Winner: ${winnerLabel}`;
  if (!fogOfWar && !giveaway && chessStatus === 'stalemate') statusText = 'Draw (Stalemate)';
  if (!fogOfWar && !giveaway && chessStatus === 'draw') statusText = 'Draw';
  if (repetitionDraw) statusText = 'Draw by repetition';
  if (mustCapture && turn === userColor) statusText = `Turn: ${turnLabel} — must capture`;
  if (clock.timeoutWinner) {
    statusText = `Win on time: ${clock.timeoutWinner === userColor ? 'You' : bot.name}`;
  }
  if (timeoutOutcome.timeoutDraw) statusText = 'Draw — time ran out against a bare royal knight';
  if (resignedBy) statusText = `You resigned — ${bot.name} wins`;
  if (kingOfTheHillWinner) {
    statusText = `${kingOfTheHillWinner === userColor ? 'You win' : `${bot.name} wins`} by King of the Hill!`;
  }
  if (threeCheckWinner) {
    statusText = `${threeCheckWinner === userColor ? 'You win' : `${bot.name} wins`} by Three-Check!`;
  }
  if (giveawayWinner) {
    statusText = `${giveawayWinner === userColor ? 'You win' : `${bot.name} wins`} — no legal moves left!`;
  }
  if (atomicWinner) {
    statusText = `${atomicWinner === userColor ? 'You win' : `${bot.name} wins`} by exploding the king!`;
  }
  if (placingDuck && !duckWinner) statusText = 'Your turn — place the duck 🦆';
  if (duckBlockade) statusText = 'Draw — no legal moves (blockaded by the duck)';
  if (duckWinner) {
    statusText = `${duckWinner === userColor ? 'You win' : `${bot.name} wins`} by capturing the king!`;
  }
  if (spellChessWinner) {
    statusText = `${spellChessWinner === userColor ? 'You win' : `${bot.name} wins`} by capturing the king!`;
  }
  if (hordeWinner) {
    statusText = `${hordeWinner === userColor ? 'You win' : `${bot.name} wins`} — the horde is destroyed!`;
  }
  if (racingKingsOutcome === 'draw') {
    statusText = 'Draw — both kings reached the 8th rank';
  } else if (racingKingsOutcome) {
    statusText = `${racingKingsOutcome === userColor ? 'You win' : `${bot.name} wins`} — king on the 8th rank!`;
  }
  if (fogOfWarWinner) {
    statusText = `${fogOfWarWinner === userColor ? 'You win' : `${bot.name} wins`} by capturing the king!`;
  }

  const outcome = getGameOutcome(
    chessStatus,
    turn,
    timeoutOutcome.timeoutWinner,
    resignedBy,
    false,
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
  const winnerColor: PieceColor | null =
    outcome.over && outcome.result !== '1/2-1/2' ? (outcome.result === '1-0' ? 'w' : 'b') : null;
  const summaryTitle = !outcome.over ? '' : outcome.result === '1/2-1/2' ? 'Draw' : winnerColor === userColor ? 'You Won' : 'Bot Won';
  const summarySubtitle = outcome.over ? describeEndReason(outcome.reason) : '';

  // Updates this device's internal per-category rating exactly once per finished game — bullet/
  // blitz/rapid only (daily/unlimited aren't rated, see RATING_CATEGORIES) — using the bot's real,
  // fixed ELO as a genuinely calibrated opponent strength.
  const ratingRecordedRef = useRef(false);
  useEffect(() => {
    if (!outcome.over) {
      ratingRecordedRef.current = false;
      return;
    }
    if (ratingRecordedRef.current) return;
    ratingRecordedRef.current = true;
    // From Position (command #50) is neither rated nor counted for achievements: the bot's ELO is calibrated on normal games, not on an arbitrary
    // (possibly lopsided) start. A separate early return, so the exclusion line below (pinned verbatim by the variants' tests) is untouched.
    if (fromPosition) return;
    const result = outcome.result === '1/2-1/2' ? 0.5 : winnerColor === userColor ? 1 : 0;
    const ratingCategory = toRatingCategory(timeControl.category);
    // Giveaway and Atomic are different games with a heuristic (not ELO-calibrated) opponent — they must
    // not move the player's chess rating or unlock rating-based achievements. Spell Chess was deliberately
    // considered and left OUT of this exclusion: its base move comes from the real Stockfish call like Classic's
    // (only the spell CAST is heuristic, chooseSpellChessBotCast), so the opponent IS ELO-calibrated. Not an
    // oversight — do not add !spellChess here. Horde, by contrast, IS excluded: its bot is the same kind of heuristic
    // (chooseHordeBotMove, no Stockfish) as Giveaway/Atomic/Duck Chess. Crazyhouse is excluded for the same reason
    // (chooseCrazyhouseBotMove — a heuristic bot, and a different game).
    if (ratingCategory && !giveaway && !atomic && !duckChess && !horde && !racingKings && !torpedo && !knightmate && !crazyhouse) recordRatedGame(ratingCategory, bot.elo, result, authToken);

    if (result === 1 && !giveaway && !atomic && !duckChess && !horde && !racingKings && !torpedo && !knightmate && !crazyhouse) {
      if (bot.elo >= 2000) unlockAchievement('giant_slayer');
      if (wasMaterialDownRef.current) unlockAchievement('comeback_win');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outcome.over]);

  // Memoized — passed straight through to ChessBoard (now React.memo'd), so a reference that
  // changes every render (as a plain inline function would) would force the whole board to
  // re-render on every clock tick regardless of whether the position actually changed.
  const handleMove = useCallback(
    (move: Move, newFen: string) => {
      if (viewIndex !== null) return;
      clock.applyIncrement(userColor);
      playMoveSound(move);
      triggerMoveHaptics(move);
      // Spell Chess: see LocalGameScreen's identical block — a cast (if any) is applied first, THEN
      // afterSpellChessMove advances cooldowns/expires whatever was still pending, exactly once per
      // ply. This handleMove is only ever reached for the human's own move (the bot's move is applied
      // directly in the bot-move effect below), so the mover here is always userColor.
      const spellStateAfter = spellChess
        ? afterSpellChessMove(
            move.spell
              ? move.spell.type === 'freeze'
                ? castFreeze(spellState, userColor, move.spell.center)
                : castJump(spellState, userColor, move.spell.square)
              : spellState,
            userColor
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
        const winner = getFogOfWarWinner(move, userColor);
        if (winner) setFogOfWarWinner(winner);
      }
    },
    [viewIndex, clock.applyIncrement, userColor, fen, fogOfWar, duckChess, duckSquare, spellChess, spellState, crazyhouse, crazyhouseState]
  );

  // Premove: queued while the bot is "thinking" (see ChessBoard's premoveColor/onPremove), played
  // automatically via handleMove the instant it's actually the user's turn again — same pattern
  // as OnlineGameScreen's premove, just resolved against the bot's move landing instead of a
  // socket event.
  //
  // TODO(follow-up cleanup): this is one of two inline copies of the same premove slot (the other is OnlineGameScreen's); the 4 Player
  // screen uses the shared logic/usePremove.ts + logic/premove.ts, which implement exactly these rules. Migrate both 2-player screens
  // to it once Online can be properly exercised — deliberately NOT done in the 4 Player arrows/premove pass. Note the shared hook also
  // clears its "illegal" notice after the player moves, where these copies keep it until the next premove/cancel.
  const [premove, setPremove] = useState<PremoveIntent | null>(null);
  const [premoveInvalid, setPremoveInvalid] = useState(false);

  // Memoized for the same reason as handleMove above — also passed straight to ChessBoard.
  const handleQueuePremove = useCallback((intent: PremoveIntent) => {
    setPremove(intent);
    setPremoveInvalid(false);
  }, []);

  const handleCancelPremove = () => {
    setPremove(null);
    setPremoveInvalid(false);
  };

  // The "cancelled" line is a one-off message (command #34: it stayed for dozens of moves on the phone): it goes at the next move by
  // either side (the FEN changed) or after a few seconds, whichever comes first (logic/useTransientNotice.ts).
  useTransientNotice(premoveInvalid, fen, () => setPremoveInvalid(false));

  useEffect(() => {
    if (!premove || turn !== userColor || gameOver) return;
    setPremove(null);
    const premoveEngine = new ChessEngine(fen, { chess960, initialFen });
    const move = fogOfWar
      ? premoveEngine.movePseudoLegal(premove.from, premove.to, premove.promotion)
      : premoveEngine.move(premove.from, premove.to, premove.promotion);
    if (move) {
      handleMove(move, premoveEngine.getFen());
    } else {
      setPremoveInvalid(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, premove]);

  const handleReset = () => {
    const nextInitialFen = initialFenProp ?? (knightmate ? KNIGHTMATE_START_FEN : racingKings ? RACING_KINGS_START_FEN : horde ? HORDE_START_FEN : chess960 ? generateChess960Position() : START_FEN);
    setInitialFen(nextInitialFen);
    setFen(nextInitialFen);
    setLastMove(null);
    setHistory([]);
    botRetry.clearError();
    hintRetry.clearError();
    setResetCount((c) => c + 1);
    setOpeningName(null);
    setResignedBy(null);
    setHintText(null);
    setShowOptions(false);
    setViewIndex(null);
    setPremove(null);
    setPremoveInvalid(false);
    setFogOfWarWinner(null);
    wasMaterialDownRef.current = false;
    clock.reset();
  };

  const handleResign = () => {
    if (gameOver) return;
    setShowOptions(false);
    appAlert('Resign?', 'This ends the game as a loss.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Resign', style: 'destructive', onPress: () => setResignedBy(userColor) },
    ]);
  };

  // Pops both the user's last move AND the bot's reply to it, so it's the user's turn again —
  // only enabled on the user's turn (i.e. once the bot has already replied), which means
  // `history` always has an even length here and this slice is always safe.
  const handleUndo = () => {
    if (gameOver || botThinking || turn !== userColor || history.length < 2 || isReviewing) return;
    const target = history[history.length - 2];
    setHistory((h) => h.slice(0, -2));
    setFen(target.fenBefore);
    setLastMove(history.length >= 3 ? history[history.length - 3].move : null);
    setOpeningName(null);
    setHintText(null);
  };

  // Disabled for Fog of War — see LocalGameScreen's identical handleHintPress for why (reads the
  // true, full position, which would just hand the player a way around the whole variant).
  const handleHintPress = () => {
    if (gameOver || hintLoading || botThinking || turn !== userColor || isReviewing || fogOfWar || giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse) return;
    setHintText(null);
    hintRetry.clearError();
    setHintLoading(true);
    setHintRequestKey((k) => k + 1);
  };

  // Same local-only review mechanism as LocalGameScreen/OnlineGameScreen — tapping a move in the
  // strip never touches `fen`/`history` (the live game the bot keeps playing against), it only
  // changes which position is displayed.
  const positions = useMemo(() => [initialFen, ...history.map((h) => h.fenAfter)], [initialFen, history]);
  const isReviewing = viewIndex !== null;
  const displayFen = isReviewing ? positions[viewIndex as number] : fen;
  const selectedMoveIndex = isReviewing ? (viewIndex as number) - 1 : history.length - 1;
  const displayLastMove = selectedMoveIndex >= 0 ? history[selectedMoveIndex].move : null;

  // Disabled for Fog of War — see LocalGameScreen's identical handleSelectMove for why (would
  // expose `positions`' real, unredacted fenAfter snapshots).
  const selectMove = useStableCallback((index: number) => handleSelectMove(index)); // (one identity for the memoized move list: command #33)
  const handleSelectMove = (index: number) => {
    if (fogOfWar) return;
    const next = index + 1;
    setViewIndex(next >= positions.length - 1 ? null : next);
  };

  const fogMoveListMoves = fogRedactedHistory?.map((entry) => ({ san: entry.revealed ? entry.san : '?' })) ?? [];
  const lastMoveSanDisplay = lastMoveRevealed
    ? lastMove && duckChess
      ? duckMoveNotation(lastMove)
      : lastMove && spellChess
        ? spellMoveNotation(lastMove, lastMove.spell ?? null)
        : lastMove?.san
    : '???';
  // Crazyhouse: the reserves/promoted squares of the position being DISPLAYED (live, or the one picked in the move strip).
  const displayCrazyhouse = crazyhouse ? plyStateAtView(history, viewIndex, (h) => h.crazyhouse, initialCrazyhouseState()) : undefined;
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

  // Flipping the board also swaps which row (You / the bot) sits on top vs bottom, so each row
  // always stays next to "its own" side of the board.
  const topColor: PieceColor = flipped ? userColor : botColor;
  const bottomColor: PieceColor = flipped ? botColor : userColor;
  const playerInfo = (color: PieceColor) => ({
    label: color === userColor ? 'You' : bot.name,
    captured: color === 'w' ? whiteCaptured : blackCaptured,
    iconColor: (color === 'w' ? 'b' : 'w') as PieceColor,
    advantage: color === 'w' ? (materialDiff > 0 ? materialDiff : 0) : materialDiff < 0 ? -materialDiff : 0,
    checks: checkCounts ? checkCounts[color] : null,
  });
  const top = playerInfo(topColor);
  const bottom = playerInfo(bottomColor);

  return (
    <View style={styles.container}>
      <StockfishBridge key={bridgeKey} ref={handleBridgeRef} onLine={handleEngineLine} html={engineRuntime.buildHtml()} />
      <ScreenHeader
        title="Chess — vs Bot"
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
                            : racingKings
                              ? 'Racing Kings'
                              : torpedo
                              ? 'Torpedo'
                              : knightmate
                              ? 'Knightmate'
                            : horde
                              ? 'Horde'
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
                  { key: 'resign', label: 'Resign', onPress: handleResign, disabled: gameOver },
                  {
                    key: 'hint',
                    label: 'Hint',
                    onPress: handleHintPress,
                    disabled: gameOver || hintLoading || botThinking || turn !== userColor || isReviewing || fogOfWar || giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse,
                  },
                  {
                    key: 'undo',
                    label: 'Undo',
                    onPress: handleUndo,
                    disabled: gameOver || botThinking || turn !== userColor || history.length < 2 || isReviewing,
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
              {lastMove && <Text style={styles.lastMove}>Last move: {lastMoveSanDisplay}</Text>}
              <View style={styles.footerButtons}>
                <Pressable style={styles.resetButton} onPress={handleReset}>
                  <Text style={styles.resetButtonText}>New Game</Text>
                </Pressable>
              </View>
            </View>
          </>
        }
      >
        <Text style={styles.subtitle}>
          {giveaway ? 'Giveaway bot' : atomic ? 'Atomic bot' : duckChess ? 'Duck Chess bot' : horde ? 'Horde bot' : racingKings ? 'Racing Kings bot' : torpedo ? 'Torpedo bot' : knightmate ? 'Knightmate bot' : crazyhouse ? 'Crazyhouse bot' : getEngineName(engineId)} · {bot.name} (ELO {bot.elo}) · {timeControl.label}
        </Text>
        {/* The "bot is thinking" indicator rides inline on the status row instead of its own row --
            giving it a separate row (as before) adds enough height that Spell Chess's extra Freeze/Jump
            button row inside ChessBoard pushes the bottom clock past GameScreenBody's overflow:hidden
            content area, clipping it. Keeping everything on one row keeps the height budget unchanged. */}
        {!gameOver && (
          <View style={styles.statusRow}>
            {mustCapture && turn === userColor && !isReviewing ? (
              <MandatoryCaptureBanner lead="Your turn" nudged={captureNudged} />
            ) : (
              <Text style={styles.status}>{statusText}</Text>
            )}
            {botThinking && (
              <>
                <ActivityIndicator size="small" color={colors.text} style={styles.thinkingIndicator} />
                <Text style={styles.thinkingText}>Thinking...</Text>
              </>
            )}
          </View>
        )}
        {isReviewing && <Text style={styles.reviewingText}>Reviewing move history (not live)</Text>}
        {engineError && <EngineErrorRow message={engineError} onRetry={handleEngineRetry} testIDPrefix="bot-engine" />}
        {hintRetry.engineError && <EngineErrorRow message={hintRetry.engineError} onRetry={handleHintRetry} testIDPrefix="bot-hint" />}
        {premoveInvalid && <Text style={styles.errorText}>Premove was no longer legal — cancelled.</Text>}
        {premove && turn === botColor && (
          <View style={styles.premoveRow}>
            <Text style={styles.premoveText}>
              Premove queued: {premove.from}-{premove.to}
            </Text>
            <Pressable style={styles.premoveCancelButton} onPress={handleCancelPremove}>
              <Text style={styles.premoveCancelButtonText}>Cancel</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.playerRow}>
          <ClockText
            store={clock.store}
            color={topColor}
            label={top.label}
            showTime={clock.hasClock}
            suffix={top.checks !== null ? ` · Checks: ${top.checks}/${THREE_CHECK_TARGET}` : undefined}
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
          orientation={flipped ? botColor : userColor}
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
          // No premoves in Giveaway: mandatory capture changes which moves are legal after the
          // opponent's reply, so a queued move is almost never still valid when its turn comes. Atomic
          // has none either: explosions change the legal moves just as drastically, and the premove
          // executor (see the premove effect) builds a plain engine that knows nothing of its rules.
          // Spell Chess: no premoves either, for the same root reason — a queued move can't carry a
          // cast, and frozen squares/an active jump can flip whether it's even still legal.
          premoveColor={giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse ? undefined : userColor}
          onPremove={giveaway || atomic || duckChess || spellChess || horde || racingKings || torpedo || knightmate || crazyhouse ? undefined : handleQueuePremove}
        />

        <View style={styles.playerRow}>
          <ClockText
            store={clock.store}
            color={bottomColor}
            label={bottom.label}
            showTime={clock.hasClock}
            suffix={bottom.checks !== null ? ` · Checks: ${bottom.checks}/${THREE_CHECK_TARGET}` : undefined}
            style={[styles.clock, turn === bottomColor && !gameOver && styles.clockActive]}
          />
          <CapturedPieces pieces={bottom.captured} color={bottom.iconColor} advantage={bottom.advantage} />
        </View>

        {hintLoading && <Text style={styles.hintText}>Thinking of a hint...</Text>}
        {!hintLoading && hintText && <Text style={styles.hintText}>Hint: {hintText}</Text>}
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
        players={[{ label: 'You', color: userColor }]}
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
    subtitle: {
      fontSize: 13,
      color: colors.textSecondary,
    },
    status: {
      fontSize: 16,
      color: colors.text,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    thinkingIndicator: {
      marginLeft: 2,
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
    thinkingText: {
      fontSize: 14,
      color: colors.text,
      fontStyle: 'italic',
    },
    errorText: {
      fontSize: 13,
      color: colors.danger,
    },
    premoveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    premoveText: {
      fontSize: 13,
      fontStyle: 'italic',
      color: colors.gold,
    },
    premoveCancelButton: {
      paddingVertical: 4,
      paddingHorizontal: 10,
      borderRadius: 6,
      backgroundColor: colors.buttonBackground,
    },
    premoveCancelButtonText: {
      fontSize: 12,
      fontWeight: '600',
      color: '#fff',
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
