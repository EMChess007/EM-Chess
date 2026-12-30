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
import MultiSeatWideBody from '../components/MultiSeatWideBody';
import { NowProvider } from '../components/NowClock';
import RulesSheet from '../components/RulesSheet';
import ScreenHeader from '../components/ScreenHeader';
import { useStableCallback } from '../components/useStableCallback';
import MultiSeatBotBridge from '../engine/MultiSeatBotBridge';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
import { playMoveSound } from '../logic/moveSounds';
import { EMPTY, activeSeats, isActive, type Move, type MultiSeatState, type SeatCount } from '../logic/multiSeat';
import { multiSeatBotRng } from '../logic/multiSeat/bot';
import { MULTI_SEAT_NAMES, boardWidthFor, positionEpoch } from '../logic/multiSeatBoardView';
import { canUndo, flagIfDue, newLocalGame, playLocal, resignLocal, seatStatus, undoLocal, type LocalGame } from '../logic/multiSeatGame';
import { describePremove, resolvePremove, type MultiSeatPremove } from '../logic/multiSeatPremove';
import { humanSeatsOf, humanToPlay, playersOf, statusLine, type MultiSeatSetup } from '../logic/multiSeatSetup';
import { MULTI_SEAT_SUBTITLE, multiSeatRules, multiSeatTitle } from '../logic/multiSeatUi';
import { isAutoTurn, setAutoTurn } from '../logic/multiSeatViewSettings';
import { wideLayout } from '../logic/multiSeatZoom';
import { describePremoveCancel } from '../logic/premove';
import { useBoardZoom } from '../logic/useBoardZoom';
import { useMultiSeatBot } from '../logic/useMultiSeatBot';
import { useMultiSeatClock } from '../logic/useMultiSeatClock';
import { usePremove } from '../logic/usePremove';
import type { TimeControl } from '../types/timeControl';

interface MultiSeatGameScreenProps {
  /** Who plays each seat: humans at this device and bots, in any mix with at least one human. */
  setup: MultiSeatSetup;
  timeControl: TimeControl;
  /** A TEST SEAM: begin from this position instead of the start. The app never passes it; New Game always starts from the real start. */
  startFrom?: MultiSeatState;
  /** A TEST SEAM: the seed of the bots' think times and mistakes (the app: a random one per screen). */
  seed?: number;
  onExit: () => void;
}

/**
 * Local 3, 5 or 6 Player Chess, as many as the setup has seats (commands #89 - #91, #94, #96; MULTISEAT_SPEC.md sections 14, 15, 18 and 19): humans at one device and / or bots, as the setup says. The game is one immutable `LocalGame`
 * (logic/multiSeatGame.ts), the rules are the engine's, the clocks are drawn outside this screen's state (useMultiSeatClock). Not saved, not rated, nothing online.
 *
 * THE BOARD'S BOTTOM. One human: always that seat. Several: the human to move, and while bots play the next human to come (`humanToPlay`), unless Auto-turn is off.
 * TWO LAYOUTS of the same parts: 3 players in portrait; 5 and 6, whose cells are too small on a portrait phone, in landscape with a board that zooms (MultiSeatWideBody).
 * BOTS think in a hidden WebView (useMultiSeatBot). While they do, the human at the bottom may queue ONE premove (logic/usePremove.ts, as in 4 Player). A human who is out may watch the rest.
 */
export default function MultiSeatGameScreen({ setup, timeControl, startFrom, seed, onExit }: MultiSeatGameScreenProps) {
  const styles = createStyles(useAppColors());
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const seats = setup.length as SeatCount;
  const humans = humanSeatsOf(setup);
  const alone = humans.length === 1;
  const withBots = humans.length < seats;

  const [game, setGame] = useState<LocalGame>(() => newLocalGame(seats, timeControl, Date.now(), startFrom));
  const [rng] = useState(() => multiSeatBotRng(seed ?? Math.floor(Math.random() * 0x100000000)));
  const [players] = useState(() => playersOf(setup));
  const [autoTurn, setAutoTurnState] = useState(isAutoTurn);
  const [fixedSeat, setFixedSeat] = useState(() => humanToPlay(game.state, setup));
  const [rulesOpen, setRulesOpen] = useState(false);
  const { state } = game;
  /** The human to move, or the next one while bots play. */
  const human = humanToPlay(state, setup);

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
  const bridgeRef = useMultiSeatBot({ game, setup, timeControl, rng, play });

  /** Whose premove it is: with several humans the next one may change while it waits (a player goes out). */
  const [premover, setPremover] = useState(human);
  const { premove, queue, cancel, cancelReason } = usePremove<MultiSeatPremove, Move>({
    isMyTurn: !state.result && state.turn === premover,
    canStillPlay: isActive(state, premover),
    gameOver: !!state.result,
    resolve: (intent) => resolvePremove(state, premover, intent),
    play,
    epoch: positionEpoch(state),
  });
  const queueFor = (intent: MultiSeatPremove) => {
    setPremover(human);
    queue(intent);
  };

  /** Undo and New Game: a premove was meant for the game as it was. */
  const jumpTo = (next: LocalGame) => {
    cancel();
    setGame(next);
  };

  // The dialog stays open while the clock runs and the bots play: its buttons act on the game as it is when they are pressed.
  const resign = useStableCallback((seat: number) => adopt(resignLocal(flagIfDue(game, Date.now()), seat, Date.now())));
  // Any human may resign at any moment, also when it is not their turn (spec section 6).
  const canResign = !state.result && humans.some((seat) => isActive(state, seat));
  const handleResign = () =>
    alone
      ? appAlert('Resign?', 'Your army turns grey and the bots play on without you.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Resign', style: 'destructive', onPress: () => resign(humans[0]) },
        ])
      : appAlert('Who resigns?', 'That army turns grey: its pieces stay on the board, do nothing and can be captured.', [
          { text: 'Cancel', style: 'cancel' },
          ...activeSeats(state)
            .filter((seat) => humans.includes(seat))
            .map((seat) => ({
              text: `${MULTI_SEAT_NAMES[seat]} resigns`,
              style: 'destructive' as const,
              onPress: () => resign(seat),
            })),
        ]);

  const viewSeat = alone || autoTurn ? human : fixedSeat;
  const toggleAutoTurn = () => {
    setFixedSeat(human); // the board stays as it is seen now
    setAutoTurnState(!autoTurn);
    void setAutoTurn(!autoTurn);
  };

  const wide = seats !== 3;
  const layout = wideLayout(seats, window, insets);
  const zoom = useBoardZoom(seats, layout.frame);

  const title = multiSeatTitle(seats);
  const subtitle = `${withBots ? 'vs bots' : MULTI_SEAT_SUBTITLE} · ${timeControl.label}`;
  const buttons = (
    <>
      <GameControlBar
        items={[
          ...(alone ? [] : [{ key: 'autoTurn', label: 'Auto-turn', onPress: toggleAutoTurn, active: autoTurn }]),
          ...(alone || autoTurn ? [] : [{ key: 'rotate', label: 'Rotate', onPress: () => setFixedSeat((fixedSeat + 1) % seats) }]),
          { key: 'resign', label: 'Resign', onPress: handleResign, disabled: !canResign },
          { key: 'undo', label: 'Undo', onPress: () => jumpTo(undoLocal(game, Date.now(), humans)), disabled: !canUndo(game, humans) },
          { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
        ]}
      />
      <View style={styles.footer}>
        <Pressable
          testID="new-game"
          style={styles.button}
          onPress={() => {
            zoom.fit();
            jumpTo(newLocalGame(seats, timeControl, Date.now()));
          }}
        >
          <Text style={styles.buttonText}>{state.result ? 'Rematch' : 'New Game'}</Text>
        </Pressable>
        {state.result && (
          <Pressable testID="back-to-menu" style={[styles.button, styles.menuButton]} onPress={onExit}>
            <Text style={styles.buttonText}>Back to menu</Text>
          </Pressable>
        )}
      </View>
    </>
  );
  const seatCards = (
    <NowProvider value={now}>
      <MultiSeatSeatStrip game={game} players={players} grid={wide} />
    </NowProvider>
  );
  const status = (
    <Text testID="game-status" style={[styles.status, state.result && styles.statusOver]}>
      {statusLine(state, seatStatus(game, state.turn), setup)}
    </Text>
  );
  const board = (
    <MultiSeatBoard
      state={state}
      viewSeat={viewSeat}
      width={wide ? zoom.area.fit.width : boardWidthFor(seats, window.width - insets.left - insets.right, window.height - insets.top - insets.bottom)}
      zoom={wide ? zoom : undefined}
      lastMove={game.lastMove}
      onMove={play}
      enableAnnotations
      ownSeat={withBots ? human : undefined}
      premove={premove}
      onPremove={queueFor}
    />
  );
  const premoveLines = (
    <>
      {cancelReason && (
        <Text testID="premove-cancelled" style={styles.errorText}>
          {describePremoveCancel(cancelReason)}
        </Text>
      )}
      {premove && state.turn !== premover && (
        <View testID="premove-queued" style={styles.premoveRow}>
          <Text style={styles.premoveText}>Premove queued: {describePremove(premove)}</Text>
          <Pressable accessibilityLabel="Cancel premove" style={styles.premoveCancel} onPress={cancel}>
            <Text style={styles.premoveCancelText}>Cancel</Text>
          </Pressable>
        </View>
      )}
    </>
  );
  const result = <MultiSeatResultCard state={state} players={players} narrow={wide} />;

  return (
    <View style={styles.container} testID="multi-seat-game">
      {withBots && <MultiSeatBotBridge ref={bridgeRef} />}
      {wide ? (
        <MultiSeatWideBody
          layout={layout}
          topInset={insets.top}
          zoom={zoom}
          title={title}
          subtitle={subtitle}
          onExit={onExit}
          board={board}
          panel={
            <>
              {status}
              {result}
              {seatCards}
              {premoveLines}
              <MultiSeatMoveList log={game.log} block />
              {buttons}
            </>
          }
        />
      ) : (
        <>
          <ScreenHeader title={title} subtitle={subtitle} onBack={onExit} backLabel="‹ Menu" />
          <MultiSeatMoveList log={game.log} />
          <GameScreenBody resultShown={!!state.result} bottomBar={buttons}>
            {seatCards}
            {status}
            {board}
            {premoveLines}
            {result}
          </GameScreenBody>
        </>
      )}
      <RulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} game={title} sections={multiSeatRules(seats)} />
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
