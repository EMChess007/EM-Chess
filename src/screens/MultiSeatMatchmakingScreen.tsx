import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, SafeAreaView, ScrollView, StyleSheet } from 'react-native';
import { connectSocket, disconnectSocket } from '../api/socket';
import { emitWithin } from '../api/socketAck';
import AccountBusyError from '../components/AccountBusyError';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import type { FindSavedGame } from '../logic/accountBusy';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { WRONG_MATCH, isMatchOf, multiQueueText, multiVariantTitle } from '../logic/multiSeatOnlineUi';
import type { MultiAck, MultiMatchFoundPayload, MultiQueueUpdatePayload, MultiVariant } from '../logic/multiSeatWire';
import type { TimeControl } from '../types/timeControl';

interface MultiSeatMatchmakingScreenProps {
  variant: MultiVariant;
  authToken: string;
  timeControl: TimeControl;
  onMatchFound: (match: MultiMatchFoundPayload) => void;
  onCancel: () => void;
  /** This device's rejoin for "already playing a game on another device" (logic/accountBusy.ts). */
  findSavedGame?: FindSavedGame;
}

/**
 * The queue for an online 3, 5 or 6 Player Chess game (commands #93, #97; MULTISEAT_SPEC.md sections 17, 20), as FourPlayerMatchmakingScreen, with one difference that is the server's rule: a human in every seat, no
 * bots, so there is no countdown. A lost connection drops the player out of the server's queue; the reconnect joins again.
 */
export default function MultiSeatMatchmakingScreen({ variant, authToken, timeControl, onMatchFound, onCancel, findSavedGame }: MultiSeatMatchmakingScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState<MultiQueueUpdatePayload | null>(null);
  // False once a match is found (the server has taken us out of the queue), the server refused, or the player cancelled.
  const queuedRef = useRef(true);

  useEffect(() => {
    const socket = connectSocket(authToken);
    queuedRef.current = true;
    const { initialSeconds, incrementSeconds, label } = timeControl;
    const join = () =>
      emitWithin<MultiAck>(socket, 'multi_join_queue', { variant, timeControl: { initialSeconds, incrementSeconds }, timeControlLabel: label }, (result) => {
        if (!queuedRef.current) return;
        if (result.unreachable) return setError(`The server did not answer. Online ${multiVariantTitle(variant)} may not be available on this server yet.`);
        if (result.ack.ok) return setError(null);
        queuedRef.current = false;
        setError(result.ack.error);
      });
    const found = (match: MultiMatchFoundPayload) => {
      queuedRef.current = false;
      if (isMatchOf(variant, match)) return onMatchFound(match);
      socket.emit('multi_resign', { roomId: match.roomId }); // do not sit in a game we will not play
      setError(WRONG_MATCH);
    };
    const joinAgain = () => {
      if (queuedRef.current) join();
    };
    socket.on('multi_queue_update', setUpdate);
    socket.on('multi_match_found', found);
    socket.io.on('reconnect', joinAgain);
    join();
    return () => {
      socket.off('multi_queue_update', setUpdate);
      socket.off('multi_match_found', found);
      socket.io.off('reconnect', joinAgain);
      if (queuedRef.current) socket.emit('multi_leave_queue', {});
    };
    // The time control and token are fixed for this screen's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = () => {
    queuedRef.current = false;
    connectSocket(authToken).emit('multi_leave_queue', {});
    disconnectSocket();
    onCancel();
  };

  const queue = multiQueueText(update);
  return (
    <SafeAreaView style={styles.container} testID="multi-queue">
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>
          {multiVariantTitle(variant)} · {timeControl.label}
        </Text>
        {error ? (
          <AccountBusyError error={error} style={styles.errorText} findSavedGame={findSavedGame} />
        ) : (
          <>
            <ActivityIndicator size="large" color={colors.text} />
            <Text style={styles.queueTitle} testID="multi-queue-title">
              {queue.title}
            </Text>
            <Text style={styles.queueDetail}>{queue.detail}</Text>
          </>
        )}
        <Pressable style={styles.button} onPress={cancel} testID="multi-queue-leave">
          <Text style={styles.buttonText}>{error ? 'Back to menu' : 'Cancel'}</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    // Centred when it fits; on a low window with large text it scrolls.
    content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 20, paddingVertical: 16 },
    title: { fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center', paddingHorizontal: 24 },
    queueTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
    queueDetail: { fontSize: 14, color: colors.textSecondary, textAlign: 'center', paddingHorizontal: 32 },
    errorText: { fontSize: 15, color: colors.danger, textAlign: 'center', paddingHorizontal: 24 },
    button: { paddingVertical: 12, paddingHorizontal: 28, backgroundColor: colors.buttonBackground, borderRadius: 8 },
    buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  });
}
