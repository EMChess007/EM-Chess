import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import { appAlert } from '../components/AppAlert';
import CapablancaRulesSheet from '../components/CapablancaRulesSheet';
import ChessBoard from '../components/ChessBoard';
import ClockText from '../components/ClockText';
import GameControlBar from '../components/GameControlBar';
import GameOptionsMenu from '../components/GameOptionsMenu';
import GameScreenBody from '../components/GameScreenBody';
import MoveListStrip from '../components/MoveListStrip';
import ScreenHeader from '../components/ScreenHeader';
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
import { capablancaLandscapeLayout, isLandscapeWindow } from '../logic/capablancaLandscapeLayout';
import { capablancaFenTurn, capablancaMaterialRows } from '../logic/capablancaMaterial';
import CapturedPieces from '../components/CapturedPieces';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { useLandscapeLock } from '../logic/screenOrientationLock';
import { buildCapablancaGamePayload } from '../logic/capablancaPgn';
import { useSaveGameOnEnd } from '../api/useSaveGameOnEnd';
import { DENSE_MAX_FONT_SIZE_MULTIPLIER } from '../logic/typography';
import CapablancaLandscapeView from './CapablancaLandscapeView';
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
import { playMoveSound } from '../logic/moveSounds';
import { useChessClock } from '../logic/useChessClock';
import type { Move, PieceColor } from '../types/chess';
import type { TimeControl } from '../types/timeControl';

interface CapablancaLocalGameProps {
  variant: CapablancaVariant;
  timeControl: TimeControl;
  /** Capablanca Random: the seed of the FIRST game's setup (a test passes one; absent = a fresh random seed). Every rematch draws a new seed. */
  seed?: number;
  /** A 10 x 8 FEN of this variant to start from (and to restart from on a rematch) instead of the variant's start; absent in the app today (a test passes one). */
  initialFen?: string;
  /** C6c (command #84): the logged-in player's token - a finished game is saved to the account (POST /games), else on this device (useSaveGameOnEnd). */
  authToken?: string | null;
  onExit: () => void;
}

/**
 * Capablanca C2 (command #77): a LOCAL (one device, two players) game of Capablanca or Capablanca Random on the 10 x 8 board. The board is the shared ChessBoard
 * (its `capablanca` prop: the engine behind the adapter of logic/capablancaGame.ts), the clock the shared useChessClock / ClockText (formatClock), the move list
 * the shared MoveListStrip. Every rule and every result comes from the capablanca engine (capablancaGameResult over the game's FENs, so threefold repetition and
 * Undo are right). A finished game is saved to the history (C6c); analysis is not offered for it. Landscape (C3, command #78): see useLandscapeLock below.
 */
export default function CapablancaLocalGame({ variant, timeControl, seed, initialFen, authToken = null, onExit }: CapablancaLocalGameProps) {
  // Capablanca C3 (command #78): the game is played in LANDSCAPE (the window is locked while this screen is mounted; logic/screenOrientationLock.ts). The layout
  // follows the window it really gets: landscape (CapablancaLandscapeView) once the window is wider than tall, the portrait layout below until then or if a lock is refused.
  useLandscapeLock();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [firstSeed] = useState(() => seed ?? newCrcSeed());
  const [fens, setFens] = useState<string[]>(() => [initialFen ?? capablancaStartFen(variant, firstSeed)]);
  const [moves, setMoves] = useState<Move[]>([]);
  const [resetCount, setResetCount] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [resignedBy, setResignedBy] = useState<PieceColor | null>(null);
  const [drawAgreed, setDrawAgreed] = useState(false);
  const [viewIndex, setViewIndex] = useState<number | null>(null); // null = live; otherwise the ply shown (0 = after the first move)

  const fen = fens[fens.length - 1];
  const engine = useMemo(() => new CapablancaBoardEngine(fen, variant), [fen, variant]);
  const turn = engine.getTurn();
  const result = useMemo(() => capablancaResultOfFens(fens), [fens]);
  const rulesOver = result.kind !== 'ongoing';
  const clock = useChessClock(timeControl, turn, rulesOver);
  const gameOver = rulesOver || clock.timeoutWinner !== null || resignedBy !== null || drawAgreed;
  const isReviewing = viewIndex !== null;

  useEffect(() => {
    if (gameOver) triggerGameEndHaptics();
  }, [gameOver]);

  // C6c (command #84): a finished game goes to the history like every other variant ([Variant "Capablanca" / "Caparandom"], logic/capablancaPgn.ts).
  const savePayload = useMemo(
    () =>
      buildCapablancaGamePayload({
        variant,
        initialFen: fens[0],
        moves,
        ending: { result, timeoutWinner: clock.timeoutWinner, resignedBy, drawAgreed },
        timeControl,
        opponentType: 'human',
      }),
    [variant, fens, moves, result, clock.timeoutWinner, resignedBy, drawAgreed, timeControl],
  );
  useSaveGameOnEnd(authToken, resetCount, savePayload);

  const turnLabel = turn === 'w' ? 'White' : 'Black';
  let statusText = engine.getStatus() === 'check' ? `${turnLabel} to move — Check!` : `${turnLabel} to move`;
  const resultText = capablancaResultText(result);
  if (resultText) statusText = resultText;
  if (clock.timeoutWinner) statusText = `Win on time: ${clock.timeoutWinner === 'w' ? 'White' : 'Black'}`;
  if (resignedBy) statusText = `${resignedBy === 'w' ? 'White' : 'Black'} resigned — ${resignedBy === 'w' ? 'Black' : 'White'} wins`;
  if (drawAgreed) statusText = 'Draw by agreement';

  const handleMove = useCallback(
    (move: Move, newFen: string) => {
      if (viewIndex !== null) return;
      clock.applyIncrement(turn);
      playMoveSound(move);
      triggerMoveHaptics(move);
      setMoves((m) => [...m, move]);
      setFens((f) => [...f, newFen]);
    },
    [viewIndex, clock.applyIncrement, turn]
  );

  const handleReset = () => {
    setFens([initialFen ?? capablancaStartFen(variant, newCrcSeed())]);
    setMoves([]);
    setResetCount((c) => c + 1);
    setResignedBy(null);
    setDrawAgreed(false);
    setShowOptions(false);
    setViewIndex(null);
    clock.reset();
  };

  const handleResign = () => {
    if (gameOver) return;
    setShowOptions(false);
    appAlert(`${turnLabel} resigns?`, 'This ends the game as a loss.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Resign', style: 'destructive', onPress: () => setResignedBy(turn) },
    ]);
  };

  const handleDrawOffer = () => {
    if (gameOver) return;
    setShowOptions(false);
    appAlert('Draw by agreement?', 'Both players agree to end the game as a draw.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Agree to Draw', onPress: () => setDrawAgreed(true) },
    ]);
  };

  const handleUndo = () => {
    if (gameOver || moves.length === 0 || isReviewing) return;
    setMoves((m) => m.slice(0, -1));
    setFens((f) => f.slice(0, -1));
  };

  const selectMove = (index: number) => setViewIndex(index === moves.length - 1 ? null : index);
  const displayFen = viewIndex === null ? fen : fens[viewIndex + 1];
  const displayLastMove = viewIndex === null ? (moves[moves.length - 1] ?? null) : moves[viewIndex];
  const topColor: PieceColor = flipped ? 'w' : 'b';
  const bottomColor: PieceColor = flipped ? 'b' : 'w';
  // Command #79b: each player's captured pieces and "+N", counted like the classic vs-Bot screen (logic/capablancaMaterial.ts).
  const material = useMemo(() => capablancaMaterialRows(moves, capablancaFenTurn(fens[0])), [moves, fens]);
  const captured = (color: PieceColor, singleLine = false) => (
    <CapturedPieces pieces={material[color].captured} color={material[color].iconColor} advantage={material[color].advantage} singleLine={singleLine} />
  );
  const clockRow = (color: PieceColor) => (
    <View style={styles.playerRow}>
      <ClockText store={clock.store} color={color} label={color === 'w' ? 'White' : 'Black'} showTime={clock.hasClock} style={[styles.clock, turn === color && !gameOver && styles.clockActive]} />
      {captured(color)}
    </View>
  );

  const rulesSheet = <CapablancaRulesSheet variant={variant} visible={rulesOpen} onClose={() => setRulesOpen(false)} />;

  if (isLandscapeWindow(window.width, window.height)) {
    const layout = capablancaLandscapeLayout(window, insets, CAPABLANCA_GEOMETRY.files, CAPABLANCA_GEOMETRY.ranks);
    const landscapeClock = (color: PieceColor) => (
      <ClockText
        store={clock.store}
        color={color}
        label={color === 'w' ? 'White' : 'Black'}
        showTime={clock.hasClock}
        maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}
        style={[styles.clock, styles.clockLandscape, turn === color && !gameOver && styles.clockActive]}
      />
    );
    return (
      <CapablancaLandscapeView
        layout={layout}
        insets={insets}
        title={`${capablancaVariantName(variant)} · ${timeControl.label}`}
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
          { key: 'flip', label: 'Flip', onPress: () => setFlipped((v) => !v) },
          { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
          { key: 'undo', label: 'Undo', onPress: handleUndo, disabled: gameOver || moves.length === 0 || isReviewing },
          { key: 'resign', label: 'Resign', onPress: handleResign, disabled: gameOver },
          { key: 'draw', label: 'Draw', onPress: handleDrawOffer, disabled: gameOver },
          { key: 'new-game', label: gameOver ? 'Rematch' : 'New Game', onPress: handleReset },
        ]}
        board={
          <ChessBoard
            key={resetCount}
            fen={displayFen}
            onMove={handleMove}
            disabled={gameOver || isReviewing}
            orientation={flipped ? 'b' : 'w'}
            lastMove={displayLastMove}
            enableAnnotations
            capablanca={variant}
            geometry={CAPABLANCA_GEOMETRY}
            squareSizeOverride={layout.squareSize}
          />
        }
        overlays={rulesSheet}
      />
    );
  }

  return (
    <View style={styles.container}>
      <ScreenHeader title="Chess — Local Game" subtitle={capablancaVariantName(variant)} onBack={onExit} backLabel="‹ Menu" />
      <MoveListStrip moves={moves.map((m) => ({ san: m.san }))} selectedIndex={viewIndex ?? moves.length - 1} autoScroll={!isReviewing} onSelectMove={selectMove} />
      <GameScreenBody
        bottomBar={
          <>
            <View style={styles.controlsWrap}>
              <GameControlBar
                items={[
                  { key: 'options', label: 'Options', onPress: () => setShowOptions((v) => !v), active: showOptions },
                  { key: 'resign', label: 'Resign', onPress: handleResign, disabled: gameOver },
                  { key: 'draw', label: 'Draw', onPress: handleDrawOffer, disabled: gameOver },
                  { key: 'undo', label: 'Undo', onPress: handleUndo, disabled: gameOver || moves.length === 0 || isReviewing },
                ]}
              />
              <GameOptionsMenu
                visible={showOptions}
                items={[
                  { label: 'Flip Board', onPress: () => setFlipped((v) => !v) },
                  { label: 'Rules', onPress: () => setRulesOpen(true) },
                ]}
              />
              {rulesSheet}
            </View>
            <View style={styles.footer}>
              <Pressable style={styles.resetButton} onPress={handleReset} testID="capablanca-new-game">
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
        {clockRow(topColor)}
        <ChessBoard
          key={resetCount}
          fen={displayFen}
          onMove={handleMove}
          disabled={gameOver || isReviewing}
          orientation={flipped ? 'b' : 'w'}
          lastMove={displayLastMove}
          enableAnnotations
          capablanca={variant}
          geometry={CAPABLANCA_GEOMETRY}
        />
        {clockRow(bottomColor)}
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
    // landscape: two clocks share one row of the side panel (capablancaLandscapeLayout CLOCKS_HEIGHT), the text capped like every dense control
    clockLandscape: { fontSize: 15, paddingHorizontal: 6, textAlign: 'center', borderWidth: 1, borderColor: colors.border },
  });
}
