import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import { appAlert } from '../components/AppAlert';
import CapablancaRulesSheet from '../components/CapablancaRulesSheet';
import ChessBoard from '../components/ChessBoard';
import ClockText from '../components/ClockText';
import GameControlBar from '../components/GameControlBar';
import GameScreenBody from '../components/GameScreenBody';
import MoveListStrip from '../components/MoveListStrip';
import ScreenHeader from '../components/ScreenHeader';
import { getBotThinkTimeMs } from '../logic/bots';
import { CAPABLANCA_BOT_MAX_THINK_MS, CAPABLANCA_BOT_SLICE_MS, capablancaBotLevel, capablancaBotRng, capablancaBotStopReason, runCapablancaBotSearch } from '../logic/capablancaBot';
import {
  CAPABLANCA_BOT_PROTOCOL_VERSION,
  capablancaBotReplyOf,
  startCapablancaBotRequestSearch,
  type CapablancaBotReply,
} from '../logic/capablancaBotProtocol';
import { formatCapablancaBotLine, type CapablancaBotLineFields } from '../logic/capablancaBotLine';
import CapablancaBotBridge, { type CapablancaBotBridgeHandle } from '../engine/CapablancaBotBridge';
import type { CapablancaBotJob } from '../engine/capablancaBotClient';
import {
  CAPABLANCA_GEOMETRY,
  CapablancaBoardEngine,
  capablancaResultOfFens,
  capablancaResultText,
  capablancaStartFen,
  capablancaVariantName,
  newCrcSeed,
  type CapablancaVariant,
} from '../logic/capablancaGame';
import { legalMoves, parseCapablancaFen, type CapablancaMove } from '../logic/capablanca';
import { capablancaLandscapeLayout, isLandscapeWindow } from '../logic/capablancaLandscapeLayout';
import { capablancaFenTurn, capablancaMaterialRows } from '../logic/capablancaMaterial';
import CapturedPieces from '../components/CapturedPieces';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { logDiagnostic } from '../logic/diagnosticLog';
import { useLandscapeLock } from '../logic/screenOrientationLock';
import { DENSE_MAX_FONT_SIZE_MULTIPLIER } from '../logic/typography';
import CapablancaLandscapeView from './CapablancaLandscapeView';
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
import { playMoveSound } from '../logic/moveSounds';
import { useChessClock } from '../logic/useChessClock';
import type { BotPersonality } from '../types/bot';
import type { ColorChoice, Move, PieceColor } from '../types/chess';
import type { TimeControl } from '../types/timeControl';
import { buildCapablancaGamePayload } from '../logic/capablancaPgn';
import { useSaveGameOnEnd } from '../api/useSaveGameOnEnd';

interface CapablancaBotGameProps {
  variant: CapablancaVariant;
  bot: BotPersonality;
  timeControl: TimeControl;
  colorChoice: ColorChoice;
  /** Capablanca Random: the seed of the FIRST game's setup and of the bot's random source (a test passes one; absent = fresh). Every new game draws a new seed. */
  seed?: number;
  /** A 10 x 8 FEN to start from instead of the variant's start (tests). */
  initialFen?: string;
  /** C6c (command #84): the logged-in player's token - a finished game is saved to the account (POST /games), else on this device (useSaveGameOnEnd). */
  authToken?: string | null;
  onExit: () => void;
}

/**
 * Capablanca C4 (command #79): Capablanca / Capablanca Random against the bot (logic/capablancaBot.ts: our own alpha-beta search; Stockfish plays 8 x 8 only).
 * The same board, clocks, move list, rules sheet, LANDSCAPE layout and orientation lock as the Local game (CapablancaLocalGame, C2 / C3): portrait again when
 * this screen unmounts (useLandscapeLock). Every rule and the result come from the capablanca engine.
 *
 * The bot never blocks the UI: its search runs in slices of CAPABLANCA_BOT_SLICE_MS of work, one per timer tick (command #79b), stopped at a hard cap (the think time the
 * clock allows, at most CAPABLANCA_BOT_MAX_THINK_MS), and its move is shown no sooner than that think time (a realistic pace, the same getBotThinkTimeMs as every
 * other bot). Each game seeds the bot's random source (the weak bots' mistakes) from the game's seed. A finished game is saved to the history (C6c). Not here: rating,
 * hints, analysis.
 */
export default function CapablancaBotGame({ variant, bot, timeControl, colorChoice, seed, initialFen, authToken = null, onExit }: CapablancaBotGameProps) {
  useLandscapeLock();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [userColor] = useState<PieceColor>(() => (colorChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : colorChoice));
  const botColor: PieceColor = userColor === 'w' ? 'b' : 'w';
  const [gameSeed, setGameSeed] = useState(() => seed ?? newCrcSeed());
  const [fens, setFens] = useState<string[]>(() => [initialFen ?? capablancaStartFen(variant, gameSeed)]);
  const [moves, setMoves] = useState<Move[]>([]);
  const [resetCount, setResetCount] = useState(0);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [resignedBy, setResignedBy] = useState<PieceColor | null>(null);
  const [viewIndex, setViewIndex] = useState<number | null>(null);
  const botRng = useMemo(() => capablancaBotRng(gameSeed ^ 0x5eed), [gameSeed]);

  const fen = fens[fens.length - 1];
  const engine = useMemo(() => new CapablancaBoardEngine(fen, variant), [fen, variant]);
  const turn = engine.getTurn();
  const result = useMemo(() => capablancaResultOfFens(fens), [fens]);
  const rulesOver = result.kind !== 'ongoing';
  const clock = useChessClock(timeControl, turn, rulesOver);
  const gameOver = rulesOver || clock.timeoutWinner !== null || resignedBy !== null;
  const isReviewing = viewIndex !== null;

  // C6c (command #84): a finished game goes to the history like every other bot game ([Variant "Capablanca" / "Caparandom"], logic/capablancaPgn.ts).
  const savePayload = useMemo(
    () =>
      buildCapablancaGamePayload({
        variant,
        initialFen: fens[0],
        moves,
        ending: { result, timeoutWinner: clock.timeoutWinner, resignedBy, drawAgreed: false },
        timeControl,
        opponentType: 'bot',
        opponentElo: bot.elo,
      }),
    [variant, fens, moves, result, clock.timeoutWinner, resignedBy, timeControl, bot.elo],
  );
  useSaveGameOnEnd(authToken, resetCount, savePayload);

  useEffect(() => {
    if (gameOver) triggerGameEndHaptics();
  }, [gameOver]);

  const playMove = useCallback(
    (move: Move, newFen: string) => {
      clock.applyIncrement(turn);
      playMoveSound(move);
      triggerMoveHaptics(move);
      setMoves((m) => [...m, move]);
      setFens((f) => [...f, newFen]);
    },
    [clock.applyIncrement, turn],
  );

  // The bot's turn: start a sliced search on the game's positions; cancel it if the position changes or the game ends first.
  const remainingRef = useRef(0);
  remainingRef.current = clock.hasClock ? clock.store.getSeconds(botColor) : timeControl.initialSeconds;
  // Command #80: the search runs first in the hidden WebView (CapablancaBotBridge: a JIT); when that is unavailable, fails, times out or answers an illegal move,
  // the in-app sliced JS runner (runCapablancaBotSearch, unchanged) runs the SAME request: the per-move seed below makes both paths give the same move.
  const bridgeRef = useRef<CapablancaBotBridgeHandle>(null);
  useEffect(() => {
    if (gameOver || turn !== botColor) return;
    const thinkMs = getBotThinkTimeMs({ timeControl, remainingSeconds: remainingRef.current, legalMoveCount: undefined, rng: botRng });
    const paceMs = Math.min(thinkMs, CAPABLANCA_BOT_MAX_THINK_MS);
    const job: CapablancaBotJob = {
      fens: [...fens],
      elo: bot.elo,
      seed: Math.floor(botRng() * 0x100000000), // one seed per move, drawn from the game's seeded source
      nodeBudget: capablancaBotLevel(bot.elo).nodeBudget,
      maxMs: Math.max(100, paceMs),
    };
    const started = Date.now();
    let cancelled = false;
    let cancelJs: (() => void) | null = null;
    let paceTimer: ReturnType<typeof setTimeout> | null = null;
    const legal = legalMoves(parseCapablancaFen(fen));
    const legalOf = (move: CapablancaMove | null): CapablancaMove | null => (move === null ? null : (legal.find((m) => m.uci === move.uci && m.kind === move.kind) ?? null));

    const finish = (reply: CapablancaBotReply, move: CapablancaMove, runner: 'webview' | 'js', tail: CapablancaBotLineFields['tail']) => {
      // C6c (command #84): `stop` names the limit that ended the search (capablancaBotStopReason: budget / depth / mate / instant / clock / cap), `think` the
      // clock's think time that set the time cap (min(think, CAPABLANCA_BOT_MAX_THINK_MS)). The line's format lives in capablancaBotLine.ts (its parser is read by e2e.mjs, command #84b).
      const stop = capablancaBotStopReason(reply, { nodeBudget: job.nodeBudget, maxDepth: capablancaBotLevel(bot.elo).depth, thinkMs });
      logDiagnostic(
        formatCapablancaBotLine({
          runner,
          elo: bot.elo,
          depth: reply.depth,
          nodes: reply.nodes,
          budget: job.nodeBudget,
          budgetReached: reply.budgetReached,
          stop,
          thinkMs,
          capMs: job.maxMs,
          ms: reply.ms,
          tail,
        }),
      );
      paceTimer = setTimeout(
        () => {
          const scratch = new CapablancaBoardEngine(fen, variant);
          // Castling is sent "king takes rook" (its rook's square): in Capablanca Random its king square can also be a plain king step (resolveCapablancaTap).
          const target = move.rookFrom ?? move.to;
          const played = scratch.move(move.from, target, move.promotion as Move['promotion']);
          if (played) playMove(played, scratch.getFen());
        },
        Math.max(0, paceMs - (Date.now() - started)),
      );
    };
    const runJs = (why: string) => {
      if (cancelled) return;
      logDiagnostic(`[capablanca-bot] webview not used (${why}) -> runner js`);
      const search = startCapablancaBotRequestSearch({ v: CAPABLANCA_BOT_PROTOCOL_VERSION, id: 0, ...job });
      cancelJs = runCapablancaBotSearch(
        search,
        { sliceMs: CAPABLANCA_BOT_SLICE_MS, hardCapMs: job.maxMs, now: () => Date.now(), schedule: (fn) => setTimeout(fn, 0) },
        (answer, stats) => {
          const move = legalOf(answer?.move ?? null);
          if (move === null) return;
          // busy = time inside the slices, wall = start to answer: wall - busy is the wait between slices (command #79b).
          finish(capablancaBotReplyOf(0, answer, search, Math.round(stats.wallMs)), move, 'js', { kind: 'js', slices: stats.slices, busyMs: Math.round(stats.busyMs) });
        },
      );
    };
    const bridge = bridgeRef.current;
    if (bridge === null) runJs('no bridge');
    else
      bridge.request(job).then(
        (reply) => {
          if (cancelled) return;
          const move = legalOf(reply.move);
          if (move === null) {
            runJs(`its answer ${reply.move?.uci ?? 'none'} is not a legal move`);
            return;
          }
          finish(reply, move, 'webview', { kind: 'webview', roundtripMs: Date.now() - started });
        },
        (error: unknown) => runJs(error instanceof Error ? error.message : String(error)),
      );
    return () => {
      cancelled = true;
      cancelJs?.();
      if (paceTimer !== null) clearTimeout(paceTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one search per position (fen) and per game; the rest is read when it starts
  }, [fen, gameOver, resetCount]);

  const handleHumanMove = useCallback(
    (move: Move, newFen: string) => {
      if (viewIndex !== null || turn !== userColor) return;
      playMove(move, newFen);
    },
    [viewIndex, turn, userColor, playMove],
  );

  const handleNewGame = () => {
    const next = newCrcSeed();
    setGameSeed(next);
    setFens([initialFen ?? capablancaStartFen(variant, next)]);
    setMoves([]);
    setResetCount((c) => c + 1);
    setResignedBy(null);
    setViewIndex(null);
    clock.reset();
  };

  const handleResign = () => {
    if (gameOver) return;
    appAlert('Resign?', 'This ends the game as a loss.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Resign', style: 'destructive', onPress: () => setResignedBy(userColor) },
    ]);
  };

  const sideName = (c: PieceColor) => (c === userColor ? 'You' : bot.name);
  let statusText = turn === userColor ? (engine.getStatus() === 'check' ? 'Your move — Check!' : 'Your move') : `${bot.name} is thinking…`;
  const resultText = capablancaResultText(result);
  if (resultText) statusText = resultText;
  if (clock.timeoutWinner) statusText = `Win on time: ${sideName(clock.timeoutWinner)}`;
  if (resignedBy) statusText = `You resigned — ${bot.name} wins`;

  const selectMove = (index: number) => setViewIndex(index === moves.length - 1 ? null : index);
  const displayFen = viewIndex === null ? fen : fens[viewIndex + 1];
  const displayLastMove = viewIndex === null ? (moves[moves.length - 1] ?? null) : moves[viewIndex];
  const boardDisabled = gameOver || isReviewing || turn !== userColor;
  const topColor = botColor;
  const bottomColor = userColor;
  const clockLabel = (c: PieceColor) => `${sideName(c)} (${c === 'w' ? 'White' : 'Black'})`;
  // Command #79b: each player's captured pieces and "+N", counted like the classic vs-Bot screen (logic/capablancaMaterial.ts).
  const material = useMemo(() => capablancaMaterialRows(moves, capablancaFenTurn(fens[0])), [moves, fens]);
  const captured = (c: PieceColor, singleLine = false) => (
    <CapturedPieces pieces={material[c].captured} color={material[c].iconColor} advantage={material[c].advantage} singleLine={singleLine} />
  );
  const rulesSheet = <CapablancaRulesSheet variant={variant} visible={rulesOpen} onClose={() => setRulesOpen(false)} />;
  const title = `${capablancaVariantName(variant)} · ${bot.name} (${bot.elo}) · ${timeControl.label}`;
  // FIRST child of both layouts' fragments: React keeps the ONE WebView (and its loaded page) when the window turns between landscape and portrait.
  const botBridge = <CapablancaBotBridge ref={bridgeRef} />;

  const board = (squareSize?: number) => (
    <ChessBoard
      key={resetCount}
      fen={displayFen}
      onMove={handleHumanMove}
      disabled={boardDisabled}
      orientation={userColor}
      lastMove={displayLastMove}
      enableAnnotations
      capablanca={variant}
      geometry={CAPABLANCA_GEOMETRY}
      {...(squareSize !== undefined ? { squareSizeOverride: squareSize } : {})}
    />
  );

  if (isLandscapeWindow(window.width, window.height)) {
    const layout = capablancaLandscapeLayout(window, insets, CAPABLANCA_GEOMETRY.files, CAPABLANCA_GEOMETRY.ranks);
    const landscapeClock = (c: PieceColor) => (
      <ClockText
        store={clock.store}
        color={c}
        label={clockLabel(c)}
        showTime={clock.hasClock}
        maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}
        style={[styles.clock, styles.clockLandscape, turn === c && !gameOver && styles.clockActive]}
      />
    );
    return (
      <>
      {botBridge}
      <CapablancaLandscapeView
        layout={layout}
        insets={insets}
        title={title}
        onExit={onExit}
        clocks={[landscapeClock(topColor), landscapeClock(bottomColor)]}
        captured={[captured(topColor, true), captured(bottomColor, true)]}
        statusText={statusText}
        statusOver={gameOver}
        reviewing={isReviewing}
        moves={moves.map((m) => m.san)}
        selectedIndex={viewIndex ?? moves.length - 1}
        autoScroll={!isReviewing}
        onSelectMove={selectMove}
        buttons={[
          { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
          { key: 'resign', label: 'Resign', onPress: handleResign, disabled: gameOver },
          { key: 'new-game', label: gameOver ? 'Rematch' : 'New Game', onPress: handleNewGame },
        ]}
        board={board(layout.squareSize)}
        overlays={rulesSheet}
      />
      </>
    );
  }

  return (
    <>
    {botBridge}
    <View style={styles.container}>
      <ScreenHeader title="Chess — vs Bot" subtitle={`${capablancaVariantName(variant)} · ${bot.name}`} onBack={onExit} backLabel="‹ Menu" />
      <MoveListStrip moves={moves.map((m) => ({ san: m.san }))} selectedIndex={viewIndex ?? moves.length - 1} autoScroll={!isReviewing} onSelectMove={selectMove} />
      <GameScreenBody
        bottomBar={
          <>
            <View style={styles.controlsWrap}>
              <GameControlBar
                items={[
                  { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
                  { key: 'resign', label: 'Resign', onPress: handleResign, disabled: gameOver },
                ]}
              />
              {rulesSheet}
            </View>
            <View style={styles.footer}>
              <Pressable style={styles.resetButton} onPress={handleNewGame} testID="capablanca-bot-new-game">
                <Text style={styles.resetButtonText}>{gameOver ? 'Rematch' : 'New Game'}</Text>
              </Pressable>
            </View>
          </>
        }
      >
        <Text style={styles.timeControlLabel}>{timeControl.label}</Text>
        <Text style={[styles.status, gameOver && styles.statusOver]} testID="capablanca-status">
          {statusText}
        </Text>
        {isReviewing && <Text style={styles.reviewingText}>Reviewing move history (not live)</Text>}
        <View style={styles.playerRow}>
          <ClockText store={clock.store} color={topColor} label={clockLabel(topColor)} showTime={clock.hasClock} style={[styles.clock, turn === topColor && !gameOver && styles.clockActive]} />
          {captured(topColor)}
        </View>
        {board()}
        <View style={styles.playerRow}>
          <ClockText store={clock.store} color={bottomColor} label={clockLabel(bottomColor)} showTime={clock.hasClock} style={[styles.clock, turn === bottomColor && !gameOver && styles.clockActive]} />
          {captured(bottomColor)}
        </View>
      </GameScreenBody>
    </View>
    </>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    controlsWrap: { position: 'relative' },
    footer: { alignItems: 'center', paddingVertical: 8 },
    resetButton: { paddingVertical: 10, paddingHorizontal: 22, borderRadius: 8, backgroundColor: colors.buttonBackground },
    resetButtonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
    timeControlLabel: { fontSize: 13, color: colors.textSecondary, textAlign: 'center', marginBottom: 4 },
    status: { fontSize: 16, fontWeight: '600', color: colors.text, textAlign: 'center', marginBottom: 6 },
    statusOver: { color: colors.accent },
    reviewingText: { fontSize: 13, color: colors.textMuted, textAlign: 'center', marginBottom: 4 },
    playerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch', paddingHorizontal: 8, marginVertical: 4 },
    clock: { fontSize: 16, fontWeight: '600', color: colors.text, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6 },
    clockActive: { backgroundColor: colors.buttonBackground, color: '#fff' },
    clockLandscape: { fontSize: 15, paddingHorizontal: 6, textAlign: 'center', borderWidth: 1, borderColor: colors.border },
  });
}
