import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text, TextInput } from '../components/AppText';
import ScreenHeader from '../components/ScreenHeader';
import TimeControlSections from '../components/TimeControlSections';
import VariantSelector, { type GameVariant } from '../components/VariantSelector';
import { connectSocket, disconnectSocket } from '../api/socket';
import { emitWithin } from '../api/socketAck';
import { SERVER_UNREACHABLE_MESSAGE } from '../logic/loadError';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import type { BugFriendRoomView } from '../logic/bughouse/roomWire';
import type { FourFriendRoomView } from '../logic/fourPlayerRoomWire';
import type { FourVariant } from '../logic/fourPlayerWire';
import { joinFriendCode, type FriendCodeAsk } from '../logic/friendCodeJoin';
import type { MultiFriendRoomView, MultiVariant } from '../logic/multiSeatWire';
import { fourVariantOfGame, isFourSeatGame, isMultiSeatGame, multiVariantOfGame, type SeatGame } from '../logic/onlineGames';
import { variantWireFlags } from '../logic/onlineVariants';
import { ONLINE_DAILY_NOTE } from '../logic/timeControls';
import type { Ack, MatchFoundPayload, SetupChessPairedPayload } from '../types/multiplayer';
import type { TimeControl } from '../types/timeControl';
import AccountBusyError from '../components/AccountBusyError';
import type { FindSavedGame } from '../logic/accountBusy';

/** Where Challenge a Friend sends the player for the 4 Player Variations (command #35) and 3, 5 and 6 Player Chess (commands #93, #97): a room to OPEN for a game, or one the code just put them in. */
export type FriendRoomTarget =
  | { kind: 'createFour'; variant: FourVariant; timeControl: TimeControl }
  | { kind: 'createBughouse'; timeControl: TimeControl }
  | { kind: 'createMulti'; variant: MultiVariant; timeControl: TimeControl }
  | { kind: 'joinedMulti'; room: MultiFriendRoomView }
  | { kind: 'joinedFour'; room: FourFriendRoomView }
  | { kind: 'joinedBughouse'; room: BugFriendRoomView };

interface ChallengeScreenProps {
  authToken: string;
  onMatchFound: (match: MatchFoundPayload) => void;
  /** Crazy Bughouse, the 4-seat games and 3, 5 and 6 Player Chess play in friend rooms (their own screens); the 2-player variants keep the challenge code below. */
  onFriendRoom: (target: FriendRoomTarget) => void;
  /** Fires instead of onMatchFound for a Setup Chess challenge — see MatchmakingScreen's
   * identical prop for why. */
  onSetupChessPaired: (paired: SetupChessPairedPayload) => void;
  onBack: () => void;
  /** From Position (command #53): the challenge starts from this FEN (already validated for play by the Board Editor; the server judges it again).
   * The screen opens straight on the time-control picker (no Join, no game chips: it is a direct challenge, never a queue or a tournament) and
   * the create_challenge payload carries `initialFen` and no variant flag. */
  fromPositionFen?: string;
  /** This device's rejoin for "already playing a game on another device" (logic/accountBusy.ts); App.tsx gives it. */
  findSavedGame?: FindSavedGame;
}

type Phase = 'menu' | 'setup' | 'waiting' | 'join';

export default function ChallengeScreen({ authToken, onMatchFound, onFriendRoom, onSetupChessPaired, onBack, fromPositionFen, findSavedGame }: ChallengeScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const startPhase: Phase = fromPositionFen ? 'setup' : 'menu';
  const [phase, setPhase] = useState<Phase>(startPhase);
  const [variant, setVariant] = useState<GameVariant | SeatGame>('classic');
  const [code, setCode] = useState<string | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef(true);

  useEffect(() => {
    if (phase !== 'waiting' && phase !== 'join') return;
    const socket = connectSocket(authToken);
    activeRef.current = true;
    const handleMatchFound = (payload: MatchFoundPayload) => {
      activeRef.current = false;
      onMatchFound(payload);
    };
    const handleSetupChessPaired = (payload: SetupChessPairedPayload) => {
      activeRef.current = false;
      onSetupChessPaired(payload);
    };
    socket.on('match_found', handleMatchFound);
    socket.on('setup_chess_paired', handleSetupChessPaired);
    return () => {
      socket.off('match_found', handleMatchFound);
      socket.off('setup_chess_paired', handleSetupChessPaired);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const handleCreate = (timeControl: TimeControl) => {
    setError(null);
    // the 4 Player Variations: a friend ROOM (its own screen opens it), not a 2-player challenge code
    if (isFourSeatGame(variant)) {
      const fourVariant = fourVariantOfGame(variant);
      onFriendRoom(fourVariant === null ? { kind: 'createBughouse', timeControl } : { kind: 'createFour', variant: fourVariant, timeControl });
      return;
    }
    if (isMultiSeatGame(variant)) {
      onFriendRoom({ kind: 'createMulti', variant: multiVariantOfGame(variant), timeControl });
      return;
    }
    const socket = connectSocket(authToken);
    emitWithin<Ack<{ code: string }>>(
      socket,
      'create_challenge',
      {
        timeControl: { initialSeconds: timeControl.initialSeconds, incrementSeconds: timeControl.incrementSeconds },
        timeControlLabel: timeControl.label,
        ...variantWireFlags(variant),
        // From Position: the variant is the untouched 'classic' (the game chips are hidden), so every flag above is false and the server accepts the FEN with them
        ...(fromPositionFen ? { initialFen: fromPositionFen } : {}),
      },
      (result) => {
        if (result.unreachable) {
          setError(SERVER_UNREACHABLE_MESSAGE); // choosing the time control again is the retry
          return;
        }
        const { ack } = result;
        if (!ack.ok) {
          setError(ack.error);
          return;
        }
        setCode(ack.code);
        setPhase('waiting');
      }
    );
  };

  const handleShareCode = () => {
    if (!code) return;
    Share.share({ message: `Play chess with me! Join with code ${code} in EM-Chess.` }).catch(() => {});
  };

  const handleCancelWaiting = () => {
    if (code) {
      const socket = connectSocket(authToken);
      socket.emit('cancel_challenge', { code }, () => {});
    }
    activeRef.current = false;
    disconnectSocket();
    setCode(null);
    setPhase(startPhase);
  };

  const handleJoin = () => {
    const trimmed = joinCodeInput.trim();
    if (!trimmed) return;
    setError(null);
    const socket = connectSocket(authToken);
    // ONE code field for every game: the code is tried as a 2-player challenge, a Crazy Bughouse room, a 4-seat room and a 3 Player Chess room (logic/friendCodeJoin.ts); a match_found (challenge) is handled by the effect above
    const ask: FriendCodeAsk = (event, payload) => new Promise((resolve) => emitWithin<Ack<{ room?: unknown }>>(socket, event, payload, (result) => resolve(result.unreachable ? { unreachable: true } : { ack: result.ack as never })));
    void joinFriendCode(trimmed, ask).then((result) => {
      if (result.kind === 'unreachable') setError(SERVER_UNREACHABLE_MESSAGE); // pressing Join again is the retry
      else if (result.kind === 'refused') setError(result.error);
      else if (result.kind === 'bughouse') onFriendRoom({ kind: 'joinedBughouse', room: result.room });
      else if (result.kind === 'four') onFriendRoom({ kind: 'joinedFour', room: result.room });
      else if (result.kind === 'multi') onFriendRoom({ kind: 'joinedMulti', room: result.room });
      // 'challenge': the server pairs both players and sends match_found
    });
  };

  const handleBack = () => {
    activeRef.current = false;
    if (phase === 'waiting' || phase === 'join') disconnectSocket();
    onBack();
  };

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Challenge a Friend"
        subtitle={fromPositionFen ? 'From Position' : undefined}
        onBack={phase === startPhase ? handleBack : () => setPhase(startPhase)}
        backLabel="‹ Back"
      />

      {phase === 'menu' && (
        <View style={styles.centerColumn}>
          <Pressable style={styles.bigButton} onPress={() => setPhase('setup')}>
            <Text style={styles.bigButtonText}>Create Challenge</Text>
            <Text style={styles.bigButtonSubtext}>Get a code to send a friend</Text>
          </Pressable>
          <Pressable style={[styles.bigButton, styles.joinButton]} onPress={() => setPhase('join')}>
            <Text style={styles.bigButtonText}>Join by Code</Text>
            <Text style={styles.bigButtonSubtext}>Enter a code a friend sent you</Text>
          </Pressable>
        </View>
      )}

      {phase === 'setup' && (
        <View style={styles.setupContainer}>
          {/* The game chips scroll with the time controls (command #35b): above the scroll view they left a sliver of a 360 x 640 phone for the controls and could not be swiped past. */}
          <ScrollView contentContainerStyle={styles.setupScrollContent}>
            {fromPositionFen ? (
              <Text style={styles.sectionTitle} testID="from-position-note">Your friend starts from the position you set up. This game is unrated.</Text>
            ) : (
              <VariantSelector<GameVariant | SeatGame> value={variant} onChange={setVariant} includeFourSeat />
            )}
            {error && <AccountBusyError error={error} style={styles.errorText} findSavedGame={findSavedGame} />}
            <TimeControlSections onSelect={handleCreate} dailyNote={ONLINE_DAILY_NOTE} />
          </ScrollView>
        </View>
      )}

      {phase === 'waiting' && (
        <View style={styles.centerColumn}>
          <ActivityIndicator size="large" color={colors.text} />
          <Text style={styles.searchingText}>Waiting for your friend to join...</Text>
          <Text style={styles.codeText}>{code}</Text>
          <Pressable style={styles.bigButton} onPress={handleShareCode}>
            <Text style={styles.bigButtonText}>Share Code</Text>
          </Pressable>
          <Pressable style={styles.cancelButton} onPress={handleCancelWaiting}>
            <Text style={styles.cancelButtonText}>Cancel</Text>
          </Pressable>
        </View>
      )}

      {phase === 'join' && (
        <View style={styles.centerColumn}>
          <Text style={styles.sectionTitle}>Enter the code your friend sent you</Text>
          <TextInput
            style={styles.codeInput}
            value={joinCodeInput}
            onChangeText={(t) => setJoinCodeInput(t.toUpperCase())}
            placeholder="ABC123"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={6}
          />
          {error && <AccountBusyError error={error} style={styles.errorText} findSavedGame={findSavedGame} />}
          <Pressable style={styles.bigButton} onPress={handleJoin}>
            <Text style={styles.bigButtonText}>Join</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function createStyles(colors: AppColors) {
  const isDark = colors.mode === 'dark';
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    centerColumn: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
      gap: 14,
    },
    setupContainer: {
      flex: 1,
      paddingHorizontal: 24,
      paddingTop: 20,
      gap: 14,
    },
    setupScrollContent: {
      gap: 18,
      paddingBottom: 24,
    },
    bigButton: {
      width: '100%',
      paddingVertical: 18,
      paddingHorizontal: 20,
      backgroundColor: colors.buttonBackground,
      borderRadius: 12,
      alignItems: 'center',
      gap: 4,
    },
    joinButton: {
      backgroundColor: colors.accent,
    },
    bigButtonText: {
      color: '#fff',
      fontSize: 17,
      fontWeight: '700',
    },
    bigButtonSubtext: {
      color: '#fff',
      fontSize: 12,
      opacity: 0.85,
    },
    section: {
      width: '100%',
      gap: 8,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
    },
    presetGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    presetButton: {
      minWidth: 80,
      paddingVertical: 10,
      paddingHorizontal: 14,
      backgroundColor: isDark ? '#3a3120' : '#f0d9b5',
      borderRadius: 8,
      borderWidth: 1,
      borderColor: isDark ? '#6b5a3a' : '#b58863',
      alignItems: 'center',
    },
    presetButtonText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.text,
    },
    searchingText: {
      fontSize: 16,
      color: colors.textSecondary,
    },
    codeText: {
      fontSize: 40,
      fontWeight: '800',
      letterSpacing: 6,
      color: colors.accent,
    },
    codeInput: {
      width: '100%',
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: 4,
      textAlign: 'center',
      paddingVertical: 14,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      backgroundColor: colors.surface,
    },
    errorText: {
      fontSize: 14,
      color: colors.danger,
      textAlign: 'center',
    },
    cancelButton: {
      paddingVertical: 10,
      paddingHorizontal: 24,
    },
    cancelButtonText: {
      fontSize: 15,
      color: colors.textSecondary,
      fontWeight: '600',
    },
  });
}
