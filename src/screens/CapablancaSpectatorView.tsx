import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '../components/AppText';
import CapablancaRulesSheet from '../components/CapablancaRulesSheet';
import CapturedPieces from '../components/CapturedPieces';
import ChessBoard from '../components/ChessBoard';
import ClockText from '../components/ClockText';
import GameScreenBody from '../components/GameScreenBody';
import MoveListStrip from '../components/MoveListStrip';
import ScreenHeader from '../components/ScreenHeader';
import { CAPABLANCA_GEOMETRY, capablancaVariantName, type CapablancaVariant } from '../logic/capablancaGame';
import { capablancaLandscapeLayout, isLandscapeWindow } from '../logic/capablancaLandscapeLayout';
import { capablancaFenTurn, capablancaMaterialRows } from '../logic/capablancaMaterial';
import { capablancaOnlineStartFen, capablancaReplayHistory, type CapablancaServerMove } from '../logic/capablancaOnline';
import { createClockStore } from '../logic/clockStore';
import { runClockTicker } from '../logic/clockTicker';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { describeEndReason } from '../logic/gameOutcomeText';
import { useLandscapeLock } from '../logic/screenOrientationLock';
import { CLOCK_TENTHS_TICK_ONLINE_MS, isUnlimitedClock } from '../logic/time';
import { DENSE_MAX_FONT_SIZE_MULTIPLIER } from '../logic/typography';
import CapablancaLandscapeView from './CapablancaLandscapeView';
import type { PieceColor } from '../types/chess';
import type { GameOverPayload, SpectateStatePayload } from '../types/multiplayer';

const noopMove = () => {};

interface CapablancaSpectatorViewProps {
  variant: CapablancaVariant;
  state: SpectateStatePayload;
  /** Every move the server reported, in order (the spectate_game history, then each spectator_move). */
  serverMoves: readonly CapablancaServerMove[];
  gameOver: GameOverPayload | null;
  whiteUsername: string;
  blackUsername: string;
  onExit: () => void;
}

/**
 * Capablanca C6a (command #82): watching an online Capablanca / Capablanca Random game (SpectatorGameScreen routes a room with the Capablanca flags here once
 * spectate_game answered). The board is the SERVER's FEN on the 10 x 8 geometry (the capablanca adapter, no chess.js), read-only, White at the bottom; the move
 * list is the server's SAN; the captured pieces come from replaying the server's moves from the game's start (a CRC room sends the start it chose as `initialFen`).
 * Landscape like every Capablanca game (portrait again when the spectator leaves).
 */
export default function CapablancaSpectatorView({ variant, state, serverMoves, gameOver, whiteUsername, blackUsername, onExit }: CapablancaSpectatorViewProps) {
  useLandscapeLock();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [clockStore] = useState(() => createClockStore(state.whiteMs / 1000, state.blackMs / 1000));
  const hasClock = !isUnlimitedClock(state.timeControl.initialSeconds);
  const turn: PieceColor = state.turn;

  useEffect(() => {
    clockStore.setSeconds('w', state.whiteMs / 1000);
    clockStore.setSeconds('b', state.blackMs / 1000);
  }, [state.whiteMs, state.blackMs, clockStore]);
  useEffect(() => {
    if (gameOver || !hasClock) return;
    return runClockTicker(clockStore, turn, CLOCK_TENTHS_TICK_ONLINE_MS);
  }, [turn, gameOver, hasClock, clockStore]);

  const startFen = capablancaOnlineStartFen(variant, state.initialFen);
  const plies = useMemo(() => capablancaReplayHistory(startFen, variant, serverMoves), [startFen, variant, serverMoves]);
  const material = useMemo(() => capablancaMaterialRows(plies.map((p) => p.move), capablancaFenTurn(startFen)), [plies, startFen]);
  const lastMove = plies.length > 0 ? plies[plies.length - 1].move : null;
  const name = (c: PieceColor) => (c === 'w' ? whiteUsername : blackUsername);

  let statusText = `${name(turn)} to move`;
  if (gameOver) statusText = `${gameOver.winner === null ? 'Draw' : `${name(gameOver.winner)} won`} ${describeEndReason(gameOver.reason)}`;

  const captured = (c: PieceColor, singleLine = false) => (
    <CapturedPieces pieces={material[c].captured} color={material[c].iconColor} advantage={material[c].advantage} singleLine={singleLine} />
  );
  const rulesSheet = <CapablancaRulesSheet variant={variant} visible={rulesOpen} onClose={() => setRulesOpen(false)} />;
  const board = (squareSize?: number) => (
    <ChessBoard
      fen={state.fen}
      onMove={noopMove}
      disabled
      orientation="w"
      lastMove={lastMove}
      enableAnnotations
      capablanca={variant}
      geometry={CAPABLANCA_GEOMETRY}
      {...(squareSize !== undefined ? { squareSizeOverride: squareSize } : {})}
    />
  );
  const sans = plies.map((p) => p.move.san);

  if (isLandscapeWindow(window.width, window.height)) {
    const layout = capablancaLandscapeLayout(window, insets, CAPABLANCA_GEOMETRY.files, CAPABLANCA_GEOMETRY.ranks);
    const clock = (c: PieceColor) => (
      <ClockText
        store={clockStore}
        color={c}
        label={name(c)}
        showTime={hasClock}
        maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}
        style={[styles.clock, styles.clockLandscape, turn === c && !gameOver && styles.clockActive]}
      />
    );
    return (
      <CapablancaLandscapeView
        layout={layout}
        insets={insets}
        title={`Spectating · ${capablancaVariantName(variant)}`}
        onExit={onExit}
        clocks={[clock('b'), clock('w')]}
        captured={[captured('b', true), captured('w', true)]}
        statusText={statusText}
        statusOver={gameOver !== null}
        reviewing={false}
        moves={sans}
        selectedIndex={sans.length - 1}
        autoScroll
        onSelectMove={() => {}}
        buttons={[{ key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) }]}
        board={board(layout.squareSize)}
        overlays={rulesSheet}
      />
    );
  }

  return (
    <View style={styles.container}>
      <ScreenHeader title="Spectating" subtitle={capablancaVariantName(variant)} onBack={onExit} backLabel="‹ Back" />
      <MoveListStrip moves={sans.map((san) => ({ san }))} selectedIndex={sans.length - 1} autoScroll onSelectMove={() => {}} />
      <GameScreenBody bottomBar={<View />}>
        <Text style={styles.status} testID="capablanca-status">
          {statusText}
        </Text>
        <View style={styles.playerRow}>
          <ClockText store={clockStore} color="b" label={name('b')} showTime={hasClock} style={[styles.clock, turn === 'b' && !gameOver && styles.clockActive]} />
          {captured('b')}
        </View>
        {board()}
        <View style={styles.playerRow}>
          <ClockText store={clockStore} color="w" label={name('w')} showTime={hasClock} style={[styles.clock, turn === 'w' && !gameOver && styles.clockActive]} />
          {captured('w')}
        </View>
        {rulesSheet}
      </GameScreenBody>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    status: { fontSize: 16, fontWeight: '600', color: colors.text, textAlign: 'center', marginBottom: 6 },
    playerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch', paddingHorizontal: 8, marginVertical: 4 },
    clock: { fontSize: 16, fontWeight: '600', color: colors.text, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6 },
    clockActive: { backgroundColor: colors.buttonBackground, color: '#fff' },
    clockLandscape: { fontSize: 15, paddingHorizontal: 6, textAlign: 'center', borderWidth: 1, borderColor: colors.border },
  });
}
