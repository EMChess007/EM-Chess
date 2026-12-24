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
import MultiSeatResultCard from '../components/MultiSeatResultCard';
import MultiSeatSeatStrip from '../components/MultiSeatSeatStrip';
import { NowProvider } from '../components/NowClock';
import RulesSheet from '../components/RulesSheet';
import ScreenHeader from '../components/ScreenHeader';
import { useStableCallback } from '../components/useStableCallback';
import MultiSeatBotBridge from '../engine/MultiSeatBotBridge';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
import { playMoveSound } from '../logic/moveSounds';
import { EMPTY, isActive, type Move, type MultiSeatState, type SeatCount } from '../logic/multiSeat';
import { multiSeatBotRng } from '../logic/multiSeat/bot';
import { boardWidthFor, positionEpoch } from '../logic/multiSeatBoardView';
import { botGameStatusText, playersOf, type MultiSeatBotSetup } from '../logic/multiSeatBotGame';
import { canUndo, flagIfDue, newLocalGame, playLocal, resignLocal, seatStatus, undoLocal, type LocalGame } from '../logic/multiSeatGame';
import { describePremove, resolvePremove, type MultiSeatPremove } from '../logic/multiSeatPremove';
import { THREE_PLAYER_TITLE, threePlayerRules } from '../logic/multiSeatUi';
import { describePremoveCancel } from '../logic/premove';
import { useMultiSeatBot } from '../logic/useMultiSeatBot';
import { useMultiSeatClock } from '../logic/useMultiSeatClock';
import { usePremove } from '../logic/usePremove';
import type { TimeControl } from '../types/timeControl';

const SEATS: SeatCount = 3;

interface MultiSeatBotGameScreenProps {
  setup: MultiSeatBotSetup;
  timeControl: TimeControl;
  /** A TEST SEAM: begin from this position instead of the start. The app never passes it; New Game always starts from the real start. */
  startFrom?: MultiSeatState;
  /** A TEST SEAM: the seed of the bots' think times and mistakes (the app: a random one per screen). */
  seed?: number;
  onExit: () => void;
}

/**
 * 3 Player Chess against bots (command #90, MULTISEAT_SPEC.md section 15): one human, a bot on every other seat. The same immutable `LocalGame`, clocks and board as the local game
 * (MultiSeatGameScreen), always turned to the human's seat. The bots think in a hidden WebView (useMultiSeatBot); while they do, the human may queue ONE premove (logic/usePremove.ts, as in
 * 4 Player). A human who is out may watch the bots finish. Not saved, not rated.
 */
export default function MultiSeatBotGameScreen({ setup, timeControl, startFrom, seed, onExit }: MultiSeatBotGameScreenProps) {
  const styles = createStyles(useAppColors());
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { humanSeat } = setup;
  const [game, setGame] = useState<LocalGame>(() => newLocalGame(SEATS, timeControl, Date.now(), startFrom));
  const [rng] = useState(() => multiSeatBotRng(seed ?? Math.floor(Math.random() * 0x100000000)));
  const [players] = useState(() => playersOf(setup));
  const [rulesOpen, setRulesOpen] = useState(false);
  const { state } = game;
  const stillPlaying = isActive(state, humanSeat);
  const humanToMove = !state.result && state.turn === humanSeat;

  const adopt = (next: LocalGame) => {
    setGame(next);
    if (next.state.result && !state.result) triggerGameEndHaptics();
  };
  const now = useMultiSeatClock(game.clock, state, () => adopt(flagIfDue(game, Date.now())));

  const play = (move: Move) => {
    const next = playLocal(game, move, Date.now());
    if (next.lastMove === move) {
      const sound = { san: move.kind === 'castle' ? 'O-O' : '', captured: move.captured === EMPTY ? undefined : ('p' as const) };
      playMoveSound(sound);
      triggerMoveHaptics(sound);
    }
    adopt(next);
  };
  const bridgeRef = useMultiSeatBot({ game, humanSeat, elos: setup.elos, timeControl, rng, play });

  const { premove, queue, cancel, cancelReason } = usePremove<MultiSeatPremove, Move>({
    isMyTurn: humanToMove,
    canStillPlay: stillPlaying,
    gameOver: !!state.result,
    resolve: (intent) => resolvePremove(state, humanSeat, intent),
    play,
    epoch: positionEpoch(state),
  });

  /** Undo and New Game: a premove was meant for the game as it was. */
  const jumpTo = (next: LocalGame) => {
    cancel();
    setGame(next);
  };

  // The dialog stays open while the bots play: its button acts on the game as it is when it is pressed.
  const resign = useStableCallback(() => adopt(resignLocal(flagIfDue(game, Date.now()), humanSeat, Date.now())));
  const handleResign = () =>
    appAlert('Resign?', 'Your army turns grey and the bots play on without you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Resign', style: 'destructive', onPress: resign },
    ]);

  const width = boardWidthFor(SEATS, window.width - insets.left - insets.right, window.height - insets.top - insets.bottom);
  return (
    <View style={styles.container} testID="multi-seat-bot-game">
      <MultiSeatBotBridge ref={bridgeRef} />
      <ScreenHeader title={THREE_PLAYER_TITLE} subtitle={`vs bots · ${timeControl.label}`} onBack={onExit} backLabel="‹ Menu" />
      <MultiSeatMoveList log={game.log} />
      <GameScreenBody
        resultShown={!!state.result}
        bottomBar={
          <>
            <GameControlBar
              items={[
                { key: 'resign', label: 'Resign', onPress: handleResign, disabled: !!state.result || !stillPlaying },
                { key: 'undo', label: 'Undo', onPress: () => jumpTo(undoLocal(game, Date.now(), humanSeat)), disabled: !canUndo(game, humanSeat) },
                { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
              ]}
            />
            <View style={styles.footer}>
              <Pressable testID="new-game" style={styles.button} onPress={() => jumpTo(newLocalGame(SEATS, timeControl, Date.now()))}>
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
          <MultiSeatSeatStrip game={game} players={players} />
        </NowProvider>
        <Text testID="game-status" style={[styles.status, state.result && styles.statusOver]}>
          {botGameStatusText(state, seatStatus(game, state.turn), setup)}
        </Text>
        <MultiSeatBoard
          state={state}
          viewSeat={humanSeat}
          width={width}
          lastMove={game.lastMove}
          onMove={play}
          enableAnnotations
          ownSeat={humanSeat}
          premove={premove}
          onPremove={queue}
        />
        {cancelReason && (
          <Text testID="premove-cancelled" style={styles.errorText}>
            {describePremoveCancel(cancelReason)}
          </Text>
        )}
        {premove && !humanToMove && (
          <View testID="premove-queued" style={styles.premoveRow}>
            <Text style={styles.premoveText}>Premove queued: {describePremove(premove)}</Text>
            <Pressable accessibilityLabel="Cancel premove" style={styles.premoveCancel} onPress={cancel}>
              <Text style={styles.premoveCancelText}>Cancel</Text>
            </Pressable>
          </View>
        )}
        <MultiSeatResultCard state={state} players={players} />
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
    errorText: { fontSize: 13, color: colors.danger, textAlign: 'center' },
    premoveRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    premoveText: { fontSize: 13, fontStyle: 'italic', color: colors.gold },
    premoveCancel: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6, backgroundColor: colors.buttonBackground },
    premoveCancelText: { fontSize: 12, fontWeight: '600', color: '#fff' },
  });
}
