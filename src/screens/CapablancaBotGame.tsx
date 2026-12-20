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
import {
  CAPABLANCA_BOT_MAX_THINK_MS,
  CAPABLANCA_BOT_SLICE_MS,
  capablancaBotRng,
  runCapablancaBotSearch,
  startCapablancaBotSearch,
} from '../logic/capablancaBot';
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
import { parseCapablancaFen } from '../logic/capablanca';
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

interface CapablancaBotGameProps {
  variant: CapablancaVariant;
  bot: BotPersonality;
  timeControl: TimeControl;
  colorChoice: ColorChoice;
  /** Capablanca Random: the seed of the FIRST game's setup and of the bot's random source (a test passes one; absent = fresh). Every new game draws a new seed. */
  seed?: number;
  /** A 10 x 8 FEN to start from instead of the variant's start (tests). */
  initialFen?: string;
  onExit: () => void;
}

/**
 * Capablanca C4 (command #79): Capablanca / Capablanca Random against the bot (logic/capablancaBot.ts: our own alpha-beta search; Stockfish plays 8 x 8 only).
 * The same board, clocks, move list, rules sheet, LANDSCAPE layout and orientation lock as the Local game (CapablancaLocalGame, C2 / C3): portrait again when
 * this screen unmounts (useLandscapeLock). Every rule and the result come from the capablanca engine.
 *
 * The bot never blocks the UI: its search runs in slices of CAPABLANCA_BOT_SLICE_MS of work, one per timer tick (command #79b), stopped at a hard cap (the think time the
 * clock allows, at most CAPABLANCA_BOT_MAX_THINK_MS), and its move is shown no sooner than that think time (a realistic pace, the same getBotThinkTimeMs as every
 * other bot). Each game seeds the bot's random source (the weak bots' mistakes) from the game's seed. Not here yet: saving the game, rating, hints, analysis.
 */
export default function CapablancaBotGame({ variant, bot, timeControl, colorChoice, seed, initialFen, onExit }: CapablancaBotGameProps) {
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
  useEffect(() => {
    if (gameOver || turn !== botColor) return;
    const history = fens.map(parseCapablancaFen);
    const search = startCapablancaBotSearch(history, bot.elo, botRng);
    const thinkMs = getBotThinkTimeMs({ timeControl, remainingSeconds: remainingRef.current, legalMoveCount: undefined, rng: botRng });
    const paceMs = Math.min(thinkMs, CAPABLANCA_BOT_MAX_THINK_MS);
    const started = Date.now();
    let paceTimer: ReturnType<typeof setTimeout> | null = null;
    const cancel = runCapablancaBotSearch(
      search,
      { sliceMs: CAPABLANCA_BOT_SLICE_MS, hardCapMs: Math.max(100, paceMs), now: () => Date.now(), schedule: (fn) => setTimeout(fn, 0) },
      (answer, stats) => {
        if (answer === null) return;
        // busy = time inside the slices, wall = start to answer: wall - busy is the wait between slices (command #79b).
        logDiagnostic(
          `[capablanca-bot] elo ${bot.elo} depth ${answer.depth} nodes ${answer.nodes} search ms ${Date.now() - started} slices ${stats.slices} busy ms ${Math.round(stats.busyMs)} wall ms ${Math.round(stats.wallMs)}`,
        );
        paceTimer = setTimeout(
          () => {
            const scratch = new CapablancaBoardEngine(fen, variant);
            // Castling is sent "king takes rook" (its rook's square): in Capablanca Random its king square can also be a plain king step (resolveCapablancaTap).
            const target = answer.move.rookFrom ?? answer.move.to;
            const played = scratch.move(answer.move.from, target, answer.move.promotion as Move['promotion']);
            if (played) playMove(played, scratch.getFen());
          },
          Math.max(0, paceMs - (Date.now() - started)),
        );
      },
    );
    return () => {
      cancel();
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
    );
  }

  return (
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
