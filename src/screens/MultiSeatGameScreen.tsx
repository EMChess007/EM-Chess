import { useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { appAlert } from '../components/AppAlert';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import GameControlBar from '../components/GameControlBar';
import GameScreenBody from '../components/GameScreenBody';
import MultiSeatBoard from '../components/MultiSeatBoard';
import MultiSeatMoveList from '../components/MultiSeatMoveList';
import MultiSeatSeatStrip from '../components/MultiSeatSeatStrip';
import { NowProvider } from '../components/NowClock';
import RulesSheet from '../components/RulesSheet';
import ScreenHeader from '../components/ScreenHeader';
import { useStableCallback } from '../components/useStableCallback';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
import { playMoveSound } from '../logic/moveSounds';
import { EMPTY, activeSeats, type Move, type MultiSeatState, type SeatCount } from '../logic/multiSeat';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES, boardWidthFor } from '../logic/multiSeatBoardView';
import { canUndo, flagIfDue, newLocalGame, playLocal, resignLocal, seatStatus, undoLocal, type LocalGame } from '../logic/multiSeatGame';
import { THREE_PLAYER_SUBTITLE, THREE_PLAYER_TITLE, gameStatusText, resultNote, resultRows, threePlayerRules } from '../logic/multiSeatUi';
import { isAutoTurn, setAutoTurn } from '../logic/multiSeatViewSettings';
import { useMultiSeatClock } from '../logic/useMultiSeatClock';
import type { TimeControl } from '../types/timeControl';

const SEATS: SeatCount = 3;

interface MultiSeatGameScreenProps {
  timeControl: TimeControl;
  /** A TEST SEAM: begin from this position instead of the start. The app never passes it; New Game always starts from the real start. */
  startFrom?: MultiSeatState;
  onExit: () => void;
}

/**
 * Local 3 Player Chess (command #89, MULTISEAT_SPEC.md section 14): three people at one device, pass and play. The game is one immutable `LocalGame` (logic/multiSeatGame.ts), the rules are the
 * engine's, the clocks are drawn outside this screen's state (useMultiSeatClock). Not saved, not rated, no bots and nothing online: those are later steps.
 */
export default function MultiSeatGameScreen({ timeControl, startFrom, onExit }: MultiSeatGameScreenProps) {
  const styles = createStyles(useAppColors());
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [game, setGame] = useState<LocalGame>(() => newLocalGame(SEATS, timeControl, Date.now(), startFrom));
  const [autoTurn, setAutoTurnState] = useState(isAutoTurn);
  const [fixedSeat, setFixedSeat] = useState(0);
  const [rulesOpen, setRulesOpen] = useState(false);
  const { state } = game;

  const adopt = (next: LocalGame) => {
    setGame(next);
    if (next.state.result && !state.result) triggerGameEndHaptics();
  };
  const now = useMultiSeatClock(game.clock, state, () => adopt(flagIfDue(game, Date.now())));

  const handleMove = (move: Move) => {
    const next = playLocal(game, move, Date.now());
    if (next.lastMove === move) {
      const sound = { san: move.kind === 'castle' ? 'O-O' : '', captured: move.captured === EMPTY ? undefined : ('p' as const) };
      playMoveSound(sound);
      triggerMoveHaptics(sound);
    }
    adopt(next);
  };

  // The dialog stays open while the clock runs: its buttons act on the game as it is when they are pressed.
  const resign = useStableCallback((seat: number) => adopt(resignLocal(flagIfDue(game, Date.now()), seat, Date.now())));
  // Any player may resign at any moment, also when it is not their turn (spec section 6).
  const handleResign = () =>
    appAlert('Who resigns?', 'That army turns grey: its pieces stay on the board, do nothing and can be captured.', [
      { text: 'Cancel', style: 'cancel' },
      ...activeSeats(state).map((seat) => ({
        text: `${MULTI_SEAT_NAMES[seat]} resigns`,
        style: 'destructive' as const,
        onPress: () => resign(seat),
      })),
    ]);

  const viewSeat = autoTurn ? state.turn : fixedSeat;
  const toggleAutoTurn = () => {
    setFixedSeat(state.turn); // the board stays as it is seen now
    setAutoTurnState(!autoTurn);
    void setAutoTurn(!autoTurn);
  };

  const width = boardWidthFor(SEATS, window.width - insets.left - insets.right, window.height - insets.top - insets.bottom);
  return (
    <View style={styles.container} testID="multi-seat-game">
      <ScreenHeader title={THREE_PLAYER_TITLE} subtitle={`${THREE_PLAYER_SUBTITLE} · ${timeControl.label}`} onBack={onExit} backLabel="‹ Menu" />
      <MultiSeatMoveList log={game.log} />
      <GameScreenBody
        resultShown={!!state.result}
        bottomBar={
          <>
            <GameControlBar
              items={[
                { key: 'autoTurn', label: 'Auto-turn', onPress: toggleAutoTurn, active: autoTurn },
                ...(autoTurn ? [] : [{ key: 'rotate', label: 'Rotate', onPress: () => setFixedSeat((fixedSeat + 1) % SEATS) }]),
                { key: 'resign', label: 'Resign', onPress: handleResign, disabled: !!state.result },
                { key: 'undo', label: 'Undo', onPress: () => setGame(undoLocal(game, Date.now())), disabled: !canUndo(game) },
                { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
              ]}
            />
            <View style={styles.footer}>
              <Pressable testID="new-game" style={styles.button} onPress={() => setGame(newLocalGame(SEATS, timeControl, Date.now()))}>
                <Text style={styles.buttonText}>{state.result ? 'Rematch' : 'New Game'}</Text>
              </Pressable>
              {state.result && (
                <Pressable testID="back-to-menu" style={[styles.button, styles.menuButton]} onPress={onExit}>
                  <Text style={styles.buttonText}>Back to menu</Text>
                </Pressable>
              )}
            </View>
          </>
        }
      >
        <NowProvider value={now}>
          <MultiSeatSeatStrip game={game} />
        </NowProvider>
        <Text testID="game-status" style={[styles.status, state.result && styles.statusOver]}>
          {gameStatusText(state, seatStatus(game, state.turn))}
        </Text>
        <MultiSeatBoard state={state} viewSeat={viewSeat} width={width} lastMove={game.lastMove} onMove={handleMove} enableAnnotations />
        {state.result && (
          <View testID="result-card" style={styles.resultCard}>
            {resultRows(state).map((row) => (
              <View key={row.seat} testID={`result-row-${row.seat}`} style={styles.resultRow}>
                <Text style={styles.resultPlace}>{row.place}.</Text>
                <View style={[styles.seatDot, { backgroundColor: MULTI_SEAT_COLORS[row.seat] }]} />
                <Text style={[styles.resultName, row.winner && styles.resultWinner]}>{MULTI_SEAT_NAMES[row.seat]}</Text>
                <Text style={styles.resultText}>{row.text}</Text>
              </View>
            ))}
            <Text style={styles.resultNote}>{resultNote(state.result.reason)}</Text>
          </View>
        )}
      </GameScreenBody>
      <RulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} game={THREE_PLAYER_TITLE} sections={threePlayerRules()} />
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 10 },
    button: { paddingVertical: 10, paddingHorizontal: 22, backgroundColor: colors.buttonBackground, borderRadius: 10 },
    menuButton: { backgroundColor: colors.textSecondary },
    buttonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
    status: { fontSize: 15, fontWeight: '600', color: colors.text, textAlign: 'center', paddingHorizontal: 12 },
    statusOver: { color: colors.gold },
    resultCard: { alignSelf: 'stretch', marginHorizontal: 16, padding: 10, gap: 4, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    resultRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    resultPlace: { width: 20, fontSize: 14, color: colors.textSecondary },
    seatDot: { width: 10, height: 10, borderRadius: 5 },
    resultName: { fontSize: 14, color: colors.text },
    resultWinner: { fontWeight: '800' },
    resultText: { flex: 1, fontSize: 13, color: colors.textSecondary, textAlign: 'right' },
    resultNote: { fontSize: 11, color: colors.textSecondary, textAlign: 'center', marginTop: 2 },
  });
}
