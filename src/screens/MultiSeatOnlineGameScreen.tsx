import { useEffect, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { appAlert } from '../components/AppAlert';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import FourPlayerChatPanel from '../components/FourPlayerChatPanel';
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
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { keepsRecordOnLoadingExit } from '../logic/leaveSeat';
import { isActive, type Move } from '../logic/multiSeat';
import { MULTI_SEAT_COLORS, boardWidthFor, positionEpoch } from '../logic/multiSeatBoardView';
import { canMove, displayLastMove, displayState, isLiveSeat } from '../logic/multiSeatOnline';
import { RESIGN_WAITING } from '../logic/multiSeatOnlineSession';
import { LEAVE_TITLE, RESIGN_MESSAGE, departureText, gridWordLimit, leaveMessage, multiVariantTitle, onlineStatusText, panelWordLimit, playerNames } from '../logic/multiSeatOnlineUi';
import { describePremove, resolvePremove, type MultiSeatPremove } from '../logic/multiSeatPremove';
import { multiSeatRules, multiSeatTitle } from '../logic/multiSeatUi';
import { MULTI_SEATS, type MultiMatchFoundPayload } from '../logic/multiSeatWire';
import { wideLayout } from '../logic/multiSeatZoom';
import { shortenWords } from '../logic/wordFit';
import { describePremoveCancel } from '../logic/premove';
import { useBoardZoom } from '../logic/useBoardZoom';
import { useMultiSeatOnlineGame } from '../logic/useMultiSeatOnlineGame';
import { usePremove } from '../logic/usePremove';
import { useExpiringNotice, useTransientNotice } from '../logic/useTransientNotice';

/** A spectator needs no account: `authToken` null for a guest. */
type MultiSeatOnlineGameScreenProps =
  | { authToken: string | null; watch: string; onExit: () => void }
  | {
      authToken: string;
      match: MultiMatchFoundPayload;
      /** The screen was reopened for a game already in progress ("Return to your game", an app restart): rejoin straight away. */
      resume: boolean;
      /** `resumable` = the player still holds a live seat, so the menu may offer "Return to your game". */
      onExit: (resumable: boolean, reason?: 'seatTakenOver') => void;
      onPlayAgain: () => void;
      /** The game is over for this player, or the server no longer has it: the app forgets the remembered rejoin token. */
      onGameEnded: () => void;
    };

/**
 * Online 3, 5 or 6 Player Chess (commands #93, #97; MULTISEAT_SPEC.md sections 17, 20), played (`match`) or watched (`watch`: the room). The board, the seat cards, the move list, the result table
 * and the two layouts (3 players in portrait; 5 and 6 in landscape with zoom, MultiSeatWideBody) are the local game's (MultiSeatGameScreen); the server is the authority for all of them (useMultiSeatOnlineGame / multiSeatOnline.ts). The player's seat is always at the bottom; the own move is shown at once
 * and taken back if the server refuses it; on the others' turns one premove may wait. A spectator turns the board (Rotate), reads the chat and can send nothing.
 */
export default function MultiSeatOnlineGameScreen(props: MultiSeatOnlineGameScreenProps) {
  const { authToken } = props;
  const player = 'match' in props ? props : null;
  const styles = createStyles(useAppColors());
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { view, connection, problem, chat, chatUnread, boardKey, seatTakenOver, now, sendMove, resign, sendChat, markChatRead, leave } = useMultiSeatOnlineGame(
    authToken,
    'match' in props ? { kind: 'player', match: props.match, resume: props.resume } : { kind: 'spectator', roomId: props.watch },
  );
  const [rotation, setRotation] = useState(0);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  /** The resignation that waits for the connection, or could not be made. */
  const [resignNote, setResignNote] = useState<string | null>(null);

  const over = !!view?.gameOver;
  const finished = over || connection === 'unavailable';
  useEffect(() => {
    if (finished) player?.onGameEnded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);
  useEffect(() => {
    if (chatOpen) markChatRead();
  }, [chatOpen, chat.length, markChatRead]);

  const connected = connection === 'connected';
  const mySeat = view?.mySeat ?? null;
  const ready = !!view && canMove(view, connected);
  const { premove, queue, cancel, cancelReason } = usePremove<MultiSeatPremove, Move>({
    // It waits until a move could really be sent, instead of being spent while the connection is down.
    isMyTurn: ready,
    canStillPlay: !!view && mySeat !== null && isActive(view.state, mySeat),
    gameOver: !view || over,
    resolve: (intent) => (view && mySeat !== null ? resolvePremove(view.state, mySeat, intent) : null),
    play: sendMove,
    epoch: view ? positionEpoch(view.state) : '',
  });
  const noticeEpoch = view ? positionEpoch(view.state) : '';
  const moveError = useExpiringNotice(view?.moveError ?? null, noticeEpoch);
  useTransientNotice(resignNote === RESIGN_WAITING ? null : resignNote, noticeEpoch, () => setResignNote(null));

  const exit = (resumable: boolean) => {
    if (!player) return props.onExit(false);
    leave();
    // Taken over by another device of this account (seatTakeover.ts): the shared rejoin record is theirs now.
    if (seatTakenOver) player.onExit(resumable, 'seatTakenOver');
    else player.onExit(resumable);
  };
  const back = () => {
    if (!player) return exit(false);
    if (!view) return exit(keepsRecordOnLoadingExit(connection, problem));
    if (!isLiveSeat(view) || connection === 'unavailable') return exit(false);
    appAlert(LEAVE_TITLE, leaveMessage(view.timeControl), [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => exit(true) },
    ]);
  };
  const askResign = () =>
    appAlert('Resign?', RESIGN_MESSAGE, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Resign',
        style: 'destructive',
        onPress: () => {
          setResignNote(null);
          resign(setResignNote);
        },
      },
    ]);

  // A spectator learns with the first snapshot how many seats the room has.
  const seats = view?.state.seats ?? (player ? MULTI_SEATS[player.match.variant] : 3);
  const wide = seats !== 3;
  const layout = wideLayout(seats, window, insets);
  // The camera is this screen's, not the board's: a move from the server, a resync or a refused move (`boardKey`) leaves the zoom and the place where they are.
  const zoom = useBoardZoom(seats, layout.frame);

  const title = player ? multiSeatTitle(seats) : 'Spectating';
  const backLabel = player ? '‹ Menu' : '‹ Back';
  if (!view) {
    return (
      <View style={styles.container} testID="multi-seat-online">
        <ScreenHeader title={title} subtitle={player ? 'Online' : undefined} onBack={back} backLabel={backLabel} />
        <Text testID="online-problem" style={styles.problem}>
          {problem ?? 'Loading…'}
        </Text>
      </View>
    );
  }

  const { state } = view;
  const names = playerNames(view);
  const departure = departureText(view);
  const statusText = onlineStatusText(view);
  // The side panel is narrow: a word too long for its lines (an account's name) ends with "…"; the accessibility label has it whole.
  const inPanel = (text: string) => (wide ? shortenWords(text, panelWordLimit(layout.panelWidth), 2) : text);
  const subtitle = `${player ? 'Online' : multiVariantTitle(view.variant)} · ${view.timeControlLabel}`;
  const controls = (
    <GameControlBar
      items={[
        player
          ? { key: 'resign', label: 'Resign', onPress: askResign, disabled: !isLiveSeat(view) || connection === 'unavailable' }
          : { key: 'rotate', label: 'Rotate', onPress: () => setRotation((rotation + 1) % seats) },
        { key: 'chat', label: chatUnread > 0 ? `Chat (${chatUnread})` : 'Chat', onPress: () => setChatOpen(!chatOpen), active: chatOpen },
        { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
      ]}
    />
  );
  const afterGame = player && over && (
    <View style={styles.footer}>
      <Pressable testID="play-again" style={styles.button} onPress={player.onPlayAgain}>
        <Text style={styles.buttonText}>Play again</Text>
      </Pressable>
      <Pressable testID="back-to-menu" style={[styles.button, styles.menuButton]} onPress={() => exit(false)}>
        <Text style={styles.buttonText}>Back to menu</Text>
      </Pressable>
    </View>
  );
  const seatCards = (
    <NowProvider value={now}>
      <MultiSeatSeatStrip game={view} players={names} online={view} grid={wide} panelWidth={wide ? layout.panelWidth : undefined} />
    </NowProvider>
  );
  const status = (
    <Text testID="game-status" accessibilityLabel={wide ? statusText : undefined} style={[styles.status, over && styles.statusOver]}>
      {inPanel(statusText)}
    </Text>
  );
  const connectionLines = (
    <>
      {connection === 'reconnecting' && (
        <Text testID="connection-lost" style={styles.warning}>
          Connection lost — trying to reconnect...
        </Text>
      )}
      {connection === 'unavailable' && (
        <Text testID="online-problem" style={styles.problem}>
          {problem ?? 'This game is no longer available.'}
        </Text>
      )}
      {connected && view.resyncing && <Text style={styles.warning}>Catching up with the game...</Text>}
    </>
  );
  const board = (
    <MultiSeatBoard
      key={boardKey}
      state={displayState(view)}
      viewSeat={mySeat ?? rotation}
      width={wide ? zoom.area.fit.width : boardWidthFor(seats, window.width - insets.left - insets.right, window.height - insets.top - insets.bottom)}
      zoom={wide ? zoom : undefined}
      lastMove={displayLastMove(view)}
      onMove={sendMove}
      enableAnnotations
      ownSeat={mySeat ?? undefined}
      interactive={ready}
      premove={premove}
      onPremove={player && !over && connection !== 'unavailable' ? queue : undefined}
    />
  );
  const notes = (
    <>
      {departure && (
        <Text testID="departure" accessibilityLabel={wide ? departure : undefined} style={styles.warning}>
          {inPanel(departure)}
        </Text>
      )}
      {moveError && (
        <Text testID="move-error" style={styles.errorText}>
          {moveError}
        </Text>
      )}
      {resignNote && (
        <Text testID="resign-note" style={styles.errorText}>
          {resignNote}
        </Text>
      )}
      {cancelReason && (
        <Text testID="premove-cancelled" style={styles.errorText}>
          {describePremoveCancel(cancelReason)}
        </Text>
      )}
      {premove && !ready && !over && (
        <View testID="premove-queued" style={styles.premoveRow}>
          <Text style={styles.premoveText}>Premove queued: {describePremove(premove)}</Text>
          <Pressable accessibilityLabel="Cancel premove" style={styles.premoveCancel} onPress={cancel}>
            <Text style={styles.premoveCancelText}>Cancel</Text>
          </Pressable>
        </View>
      )}
    </>
  );
  const chatPanel = chatOpen && <FourPlayerChatPanel messages={chat} onSend={player ? sendChat : undefined} seatColors={MULTI_SEAT_COLORS} />;
  const result = <MultiSeatResultCard state={state} players={wide ? names.map((name) => shortenWords(name, gridWordLimit(layout.panelWidth), 2)) : names} narrow={wide} />;
  return (
    <View style={styles.container} testID="multi-seat-online">
      {wide ? (
        <MultiSeatWideBody
          layout={layout}
          topInset={insets.top}
          zoom={zoom}
          title={title}
          subtitle={subtitle}
          onExit={back}
          backLabel={backLabel}
          board={board}
          panel={
            <>
              {status}
              {connectionLines}
              {result}
              {seatCards}
              {notes}
              {chatPanel}
              <MultiSeatMoveList log={view.log} block />
              {afterGame}
            </>
          }
          bar={controls}
        />
      ) : (
        <>
          <ScreenHeader title={title} subtitle={subtitle} onBack={back} backLabel={backLabel} />
          <MultiSeatMoveList log={view.log} />
          <GameScreenBody
            resultShown={over}
            bottomBar={
              <>
                {controls}
                {afterGame}
              </>
            }
          >
            {seatCards}
            {status}
            {connectionLines}
            {board}
            {notes}
            {chatPanel}
            {result}
          </GameScreenBody>
        </>
      )}
      <RulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} game={multiSeatTitle(seats)} sections={multiSeatRules(seats)} />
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
    warning: { fontSize: 13, color: colors.mode === 'dark' ? '#e0c34a' : '#8d6e00', textAlign: 'center', paddingHorizontal: 12 },
    problem: { fontSize: 14, color: colors.danger, textAlign: 'center', paddingHorizontal: 24, marginTop: 12 },
    errorText: { fontSize: 13, color: colors.danger, textAlign: 'center', paddingHorizontal: 12 },
    premoveRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    premoveText: { fontSize: 13, fontStyle: 'italic', color: colors.gold },
    premoveCancel: { paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6, backgroundColor: colors.buttonBackground },
    premoveCancelText: { fontSize: 12, fontWeight: '600', color: '#fff' },
  });
}
