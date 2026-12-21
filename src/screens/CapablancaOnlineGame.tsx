import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import { appAlert } from '../components/AppAlert';
import CapablancaRulesSheet from '../components/CapablancaRulesSheet';
import CapturedPieces from '../components/CapturedPieces';
import ChessBoard from '../components/ChessBoard';
import ClockText from '../components/ClockText';
import GameControlBar from '../components/GameControlBar';
import GameScreenBody from '../components/GameScreenBody';
import MoveListStrip from '../components/MoveListStrip';
import ScreenHeader from '../components/ScreenHeader';
import { connectSocket, disconnectSocket, releaseSocket } from '../api/socket';
import { CAPABLANCA_GEOMETRY, CapablancaBoardEngine, capablancaVariantName, type CapablancaVariant } from '../logic/capablancaGame';
import { capablancaLandscapeLayout, isLandscapeWindow } from '../logic/capablancaLandscapeLayout';
import { capablancaFenTurn, capablancaMaterialRows } from '../logic/capablancaMaterial';
import { capablancaMoveFromServer, capablancaReplayHistory, capablancaWireMove, type CapablancaPly } from '../logic/capablancaOnline';
import { createClockStore } from '../logic/clockStore';
import { runClockTicker } from '../logic/clockTicker';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { logDiagnostic } from '../logic/diagnosticLog';
import { describeEndReason } from '../logic/gameOutcomeText';
import { triggerGameEndHaptics, triggerMoveHaptics } from '../logic/haptics';
import {
  LEAVE_LIVE_GAME_MESSAGE,
  LEAVE_LIVE_GAME_RESIGN,
  LEAVE_LIVE_GAME_STAY,
  LEAVE_LIVE_GAME_TITLE,
  leaveAfterRejoin,
  leaveGivesSeatUp,
  menuAsksFirst,
  type SeatOnSocket,
} from '../logic/leaveSeat';
import { playMoveSound } from '../logic/moveSounds';
import { classifyRejoinAck } from '../logic/onlineRejoin';
import { useLandscapeLock } from '../logic/screenOrientationLock';
import { SEAT_TAKEN_OVER_EVENT, SEAT_TAKEN_OVER_MESSAGE, type SeatTakenOverPayload, isSeatTakeoverFor } from '../logic/seatTakeover';
import { CLOCK_TENTHS_TICK_ONLINE_MS, isUnlimitedClock } from '../logic/time';
import { TIME_CONTROLS } from '../logic/timeControls';
import { reattachTournamentParticipant } from '../logic/tournamentReattach';
import { DENSE_MAX_FONT_SIZE_MULTIPLIER } from '../logic/typography';
import { useE2eOnlineGameReport } from '../logic/useE2eOnlineGameReport';
import { useTransientNotice } from '../logic/useTransientNotice';
import CapablancaLandscapeView, { type LandscapeButton } from './CapablancaLandscapeView';
import type { Move, PieceColor } from '../types/chess';
import type { Ack, GameOverPayload, MatchFoundPayload, OpponentMovePayload, RejoinAck } from '../types/multiplayer';

interface CapablancaOnlineGameProps {
  authToken: string;
  match: MatchFoundPayload;
  variant: CapablancaVariant;
  onExit: (reason?: 'seatTakenOver') => void;
  keepSocketAlive?: boolean;
  resume?: boolean;
  onGameEnded?: () => void;
  tournamentId?: string;
}

/**
 * Capablanca C6a (command #82): an ONLINE Capablanca / Capablanca Random game (OnlineGameScreen routes a match with isCapablanca / isCapablancaRandom here).
 * The server owns the rules, the position, the clocks and the result: the board draws the server's FEN on the 10 x 8 geometry through the capablanca adapter
 * (no chess.js), a move is sent only when the capablanca engine finds it legal, and an answer from the server always wins (a refused move is taken back).
 * The same LANDSCAPE layout and orientation lock as Local / Bots (C3): landscape while this screen is open, portrait again when it closes.
 * Resign, draw offer / answer, leaving (resigns a live game, logic/leaveSeat.ts), rejoin (a dropped connection or an app restart: `resume`) and a seat taken over
 * from another device work as in the 8 x 8 online game. No premoves (like every non-classic online variant), no chat, no analysis / saving (C6b).
 */
export default function CapablancaOnlineGame({ authToken, match, variant, onExit, keepSocketAlive, resume, onGameEnded, tournamentId }: CapablancaOnlineGameProps) {
  useLandscapeLock();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useAppColors();
  const styles = createStyles(colors);
  const myColor = match.color;
  const opponentColor: PieceColor = myColor === 'w' ? 'b' : 'w';

  const [startFen, setStartFen] = useState(match.fen);
  const [fen, setFen] = useState(match.fen);
  const [turn, setTurn] = useState<PieceColor>(capablancaFenTurn(match.fen));
  const [plies, setPlies] = useState<CapablancaPly[]>([]);
  const [boardKey, setBoardKey] = useState(0);
  const [gameOver, setGameOver] = useState<GameOverPayload | null>(null);
  const [connectionState, setConnectionState] = useState<'connected' | 'reconnecting' | 'unavailable'>(resume ? 'reconnecting' : 'connected');
  const [opponentGraceSeconds, setOpponentGraceSeconds] = useState<number | null>(null);
  const [viewIndex, setViewIndex] = useState<number | null>(null); // null = live; else the position after that many plies
  const [drawOfferPending, setDrawOfferPending] = useState(false);
  const [incomingDrawOffer, setIncomingDrawOffer] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [seatTakenOver, setSeatTakenOver] = useState(false);
  const [clockStore] = useState(() => createClockStore(match.whiteMs / 1000, match.blackMs / 1000));
  const hasClock = !isUnlimitedClock(match.timeControl.initialSeconds);

  const fenRef = useRef(fen);
  fenRef.current = fen;
  const gameOverHandledRef = useRef(false);
  const seatTakenOverRef = useRef(false);
  const resumeRef = useRef(resume === true);
  const seatOnSocketRef = useRef<SeatOnSocket>(resume ? { kind: 'unconfirmed' } : { kind: 'confirmed' });
  const onGameEndedRef = useRef(onGameEnded);
  onGameEndedRef.current = onGameEnded;
  const tournamentIdRef = useRef(tournamentId);
  tournamentIdRef.current = tournamentId;

  // (the Android end-to-end run compares the clients ply by ply; a no-op in every other build)
  useE2eOnlineGameReport({ startFen, fen, plies, connected: connectionState === 'connected' });

  // A one-off line (a refused move, a declined draw offer) goes at the next move or after NOTICE_TTL_MS (command #34).
  useTransientNotice(notice, fen, () => setNotice(null));

  const setClocks = useCallback(
    (whiteMs: number, blackMs: number) => {
      clockStore.setSeconds('w', whiteMs / 1000);
      clockStore.setSeconds('b', blackMs / 1000);
    },
    [clockStore],
  );

  useEffect(() => {
    if (gameOver || connectionState !== 'connected' || !hasClock) return;
    return runClockTicker(clockStore, turn, CLOCK_TENTHS_TICK_ONLINE_MS);
  }, [turn, gameOver, connectionState, clockStore, hasClock]);

  useEffect(() => {
    const socket = connectSocket(authToken);

    const handleOpponentMove = (payload: OpponentMovePayload) => {
      const found = capablancaMoveFromServer(fenRef.current, payload);
      const move: Move = found?.move ?? { from: payload.from ?? '', to: payload.to ?? '', san: payload.san ?? '?' };
      if (found === null) logDiagnostic(`[capablanca-online] opponent move ${payload.san ?? '?'} not found on ${fenRef.current}: showing the server's position`);
      setPlies((list) => [...list, { move, fenAfter: payload.fen }]);
      fenRef.current = payload.fen; // (the next event may come before this one is drawn: command #84c)
      setFen(payload.fen);
      setTurn(payload.turn);
      setClocks(payload.whiteMs, payload.blackMs);
      playMoveSound(move);
      triggerMoveHaptics(move);
    };

    const handleGameOver = (payload: GameOverPayload) => {
      if (gameOverHandledRef.current) return;
      gameOverHandledRef.current = true;
      onGameEndedRef.current?.();
      setGameOver(payload);
      setDrawOfferPending(false);
      setIncomingDrawOffer(false);
      triggerGameEndHaptics();
      // Capablanca is a different game: it never moves the player's chess rating (like every other variant).
    };

    const handleDrawOffered = () => setIncomingDrawOffer(true);
    const handleDrawDeclined = () => {
      setDrawOfferPending(false);
      setNotice('Your draw offer was declined.');
    };
    const handleOpponentDisconnected = (payload: { graceSeconds: number }) => setOpponentGraceSeconds(Math.round(payload.graceSeconds));
    const handleOpponentReconnected = () => setOpponentGraceSeconds(null);
    const handleDisconnect = () => {
      if (seatTakenOverRef.current) return;
      logDiagnostic(`[capablanca-online] own connection dropped (room ${match.roomId})`);
      seatOnSocketRef.current = { kind: 'unconfirmed' };
      setConnectionState('reconnecting');
    };
    const handleSeatTakenOver = (payload: SeatTakenOverPayload) => {
      if (!isSeatTakeoverFor(payload, match.roomId) || gameOverHandledRef.current) return;
      seatTakenOverRef.current = true;
      setSeatTakenOver(true);
    };

    // The rejoin handshake (a restored connection, or the screen reopened after an app restart: `resume`). The server's history is replayed from the game's
    // START (a CRC game keeps the start the server chose: `initialFen`, else the match's own start), and the live position is the server's FEN.
    const rejoinNow = () => {
      if (gameOverHandledRef.current) {
        setConnectionState('connected');
        return;
      }
      if (seatTakenOverRef.current) return;
      let settleSeat: (seated: boolean) => void = () => {};
      seatOnSocketRef.current = { kind: 'pending', answered: new Promise<boolean>((resolve) => (settleSeat = resolve)) };
      socket.emit('rejoin_game', { roomId: match.roomId, playerToken: match.playerToken }, (ack: RejoinAck) => {
        const outcome = classifyRejoinAck(ack);
        seatOnSocketRef.current = outcome.kind === 'state' ? { kind: 'confirmed' } : { kind: 'unconfirmed' };
        settleSeat(outcome.kind === 'state');
        logDiagnostic(`[capablanca-online] rejoin_game ${outcome.kind} (room ${match.roomId})`);
        if (tournamentIdRef.current && (outcome.kind === 'state' || outcome.kind === 'finished')) reattachTournamentParticipant(socket, tournamentIdRef.current, logDiagnostic);
        if (gameOverHandledRef.current) {
          setConnectionState('connected');
          return;
        }
        if (outcome.kind === 'finished') {
          setConnectionState('connected');
          setViewIndex(null);
          handleGameOver(outcome.gameOver);
          return;
        }
        if (outcome.kind === 'unavailable') {
          setConnectionState('unavailable');
          onGameEndedRef.current?.();
          return;
        }
        if (outcome.kind === 'state') {
          const start = outcome.state.initialFen ?? match.fen;
          setStartFen(start);
          setPlies(capablancaReplayHistory(start, variant, outcome.state.moves));
          // An opponent_move can arrive right behind this answer, before the snapshot is drawn: it must be read on the SNAPSHOT's position (command #84c: its capture was lost).
          fenRef.current = outcome.state.fen;
          setFen(outcome.state.fen);
          setTurn(outcome.state.turn);
          setClocks(outcome.state.whiteMs, outcome.state.blackMs);
          setConnectionState('connected');
          setViewIndex(null);
        }
      });
    };

    socket.on('opponent_move', handleOpponentMove);
    socket.on('game_over', handleGameOver);
    socket.on('opponent_disconnected', handleOpponentDisconnected);
    socket.on('opponent_reconnected', handleOpponentReconnected);
    socket.on('disconnect', handleDisconnect);
    socket.io.on('reconnect', rejoinNow);
    socket.on('draw_offered', handleDrawOffered);
    socket.on('draw_declined', handleDrawDeclined);
    socket.on(SEAT_TAKEN_OVER_EVENT, handleSeatTakenOver);

    if (resumeRef.current) {
      resumeRef.current = false;
      if (socket.connected) rejoinNow();
      else socket.once('connect', rejoinNow);
    }

    return () => {
      socket.off('connect', rejoinNow);
      socket.off('opponent_move', handleOpponentMove);
      socket.off('game_over', handleGameOver);
      socket.off('opponent_disconnected', handleOpponentDisconnected);
      socket.off('opponent_reconnected', handleOpponentReconnected);
      socket.off('disconnect', handleDisconnect);
      socket.io.off('reconnect', rejoinNow);
      socket.off('draw_offered', handleDrawOffered);
      socket.off('draw_declined', handleDrawDeclined);
      socket.off(SEAT_TAKEN_OVER_EVENT, handleSeatTakenOver);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one subscription per game
  }, [authToken, match.roomId, match.playerToken]);

  // Cosmetic countdown of the opponent's grace period; the server alone decides an abandonment.
  useEffect(() => {
    if (opponentGraceSeconds === null || opponentGraceSeconds <= 0) return;
    const timer = setTimeout(() => setOpponentGraceSeconds((s) => (s !== null ? Math.max(0, s - 1) : null)), 1000);
    return () => clearTimeout(timer);
  }, [opponentGraceSeconds]);

  const isMyTurn = turn === myColor && gameOver === null;

  const handleMove = useCallback(
    (move: Move, newFen: string) => {
      if (gameOver || turn !== myColor || connectionState !== 'connected' || viewIndex !== null) return;
      const fenBefore = fen;
      // Only a move the capablanca engine finds legal on the live position is ever sent (a castle as "king takes rook": capablancaWireMove).
      const wire = capablancaWireMove(fenBefore, move);
      if (wire === null) {
        setBoardKey((k) => k + 1);
        return;
      }
      setNotice(null);
      setPlies((list) => [...list, { move, fenAfter: newFen }]);
      setFen(newFen);
      setTurn(opponentColor);
      playMoveSound(move);
      triggerMoveHaptics(move);
      connectSocket(authToken)
        .timeout(8000)
        .emit(
          'make_move',
          { roomId: match.roomId, ...wire },
          (err: unknown, ack?: Ack<{ fen: string; san: string; turn: PieceColor; whiteMs: number; blackMs: number }>) => {
            if (err || !ack || !ack.ok) {
              logDiagnostic(`[capablanca-online] make_move refused (room ${match.roomId}): ${wire.from}-${wire.to} | ${ack && !ack.ok ? ack.error : err ? String(err) : 'no ack'}`);
              setNotice(ack && !ack.ok ? ack.error : 'The move was not confirmed by the server.');
              setFen(fenBefore);
              setTurn(myColor);
              setPlies((list) => list.slice(0, -1));
              setBoardKey((k) => k + 1);
              return;
            }
            // The server's position wins (it is the same one unless something desynced).
            setFen(ack.fen);
            setTurn(ack.turn);
            setClocks(ack.whiteMs, ack.blackMs);
            setPlies((list) => (list.length === 0 ? list : [...list.slice(0, -1), { ...list[list.length - 1], fenAfter: ack.fen }]));
          },
        );
    },
    [gameOver, turn, myColor, connectionState, viewIndex, fen, opponentColor, authToken, match.roomId, setClocks],
  );

  const handleExit = (reason?: 'seatTakenOver') => {
    if (leaveGivesSeatUp({ gameOver: gameOver !== null, seatTakenOver, reason })) {
      const leaving = keepSocketAlive ? connectSocket(authToken) : releaseSocket();
      if (leaving) leaveAfterRejoin(leaving, match, seatOnSocketRef.current, logDiagnostic, keepSocketAlive ? undefined : () => leaving.disconnect());
    } else if (!keepSocketAlive) disconnectSocket();
    onExit(reason);
  };

  const handleMenu = () => {
    if (!menuAsksFirst({ gameOver: gameOver !== null, seatTakenOver, connection: connectionState })) {
      handleExit();
      return;
    }
    appAlert(LEAVE_LIVE_GAME_TITLE, LEAVE_LIVE_GAME_MESSAGE, [
      { text: LEAVE_LIVE_GAME_STAY, style: 'cancel' },
      { text: LEAVE_LIVE_GAME_RESIGN, style: 'destructive', onPress: () => handleExit() },
    ]);
  };

  const handleResign = () => {
    if (gameOver) return;
    appAlert('Resign?', 'This ends the game as a loss.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Resign',
        style: 'destructive',
        onPress: () => {
          connectSocket(authToken).emit('resign', { roomId: match.roomId }, (ack: Ack) => {
            if (!ack.ok) setNotice(ack.error);
          });
        },
      },
    ]);
  };

  const handleOfferDraw = () => {
    if (gameOver || drawOfferPending) return;
    connectSocket(authToken).emit('offer_draw', { roomId: match.roomId }, (ack: Ack) => {
      if (!ack.ok) {
        setNotice(ack.error);
        return;
      }
      setDrawOfferPending(true);
    });
  };

  const handleRespondDraw = (accept: boolean) => {
    setIncomingDrawOffer(false);
    connectSocket(authToken).emit('respond_draw', { roomId: match.roomId, accept }, (ack: Ack) => {
      if (!ack.ok) setNotice(ack.error);
    });
  };

  const positions = useMemo(() => [startFen, ...plies.map((p) => p.fenAfter)], [startFen, plies]);
  const isReviewing = viewIndex !== null;
  const displayFen = isReviewing ? positions[viewIndex] : fen;
  const selectedMoveIndex = isReviewing ? viewIndex - 1 : plies.length - 1;
  const displayLastMove = selectedMoveIndex >= 0 ? plies[selectedMoveIndex].move : null;
  const selectMove = (index: number) => setViewIndex(index + 1 >= positions.length - 1 ? null : index + 1);

  const inCheck = useMemo(() => new CapablancaBoardEngine(fen, variant).getStatus() === 'check', [fen, variant]);
  const material = useMemo(() => capablancaMaterialRows(plies.map((p) => p.move), capablancaFenTurn(startFen)), [plies, startFen]);

  let statusText = isMyTurn ? (inCheck ? 'Your turn — Check!' : 'Your turn') : "Opponent's turn";
  if (opponentGraceSeconds !== null && !gameOver) statusText = `Opponent disconnected — you win in ${opponentGraceSeconds}s`;
  if (drawOfferPending && !gameOver) statusText = 'Draw offer sent — waiting…';
  if (notice) statusText = notice;
  if (incomingDrawOffer && !gameOver) statusText = 'Your opponent offers a draw';
  if (connectionState === 'reconnecting') statusText = 'Reconnecting...';
  if (connectionState === 'unavailable') statusText = 'Game unavailable';
  if (gameOver) statusText = `${gameOver.winner === null ? 'Draw' : gameOver.winner === myColor ? 'You won' : 'You lost'} ${describeEndReason(gameOver.reason)}`;

  if (seatTakenOver) {
    return (
      <View style={styles.container} testID="online-seat-taken-over">
        <ScreenHeader title="Online Game" onBack={() => handleExit('seatTakenOver')} backLabel="‹ Menu" />
        <Text style={styles.message}>{SEAT_TAKEN_OVER_MESSAGE}</Text>
        <Pressable style={styles.exitButton} onPress={() => handleExit('seatTakenOver')} testID="online-seat-taken-over-exit">
          <Text style={styles.exitButtonText}>Back to menu</Text>
        </Pressable>
      </View>
    );
  }

  const boardDisabled = gameOver !== null || connectionState !== 'connected' || isReviewing || !isMyTurn;
  const sideLabel = (c: PieceColor) => `${c === myColor ? 'You' : 'Opponent'} (${c === 'w' ? 'White' : 'Black'})`;
  const captured = (c: PieceColor, singleLine = false) => (
    <CapturedPieces pieces={material[c].captured} color={material[c].iconColor} advantage={material[c].advantage} singleLine={singleLine} />
  );
  const buttons: LandscapeButton[] = [
    { key: 'rules', label: 'Rules', onPress: () => setRulesOpen(true) },
    { key: 'draw', label: 'Offer draw', onPress: handleOfferDraw, disabled: gameOver !== null || drawOfferPending || connectionState !== 'connected' },
    { key: 'resign', label: 'Resign', onPress: handleResign, disabled: gameOver !== null || connectionState !== 'connected' },
    { key: 'accept-draw', label: 'Accept draw', onPress: () => handleRespondDraw(true), disabled: !incomingDrawOffer || gameOver !== null },
    { key: 'decline-draw', label: 'Decline', onPress: () => handleRespondDraw(false), disabled: !incomingDrawOffer || gameOver !== null },
    gameOver !== null || connectionState === 'unavailable'
      ? { key: 'leave', label: 'Back to menu', onPress: () => handleExit() }
      : { key: 'live', label: 'Live', onPress: () => setViewIndex(null), disabled: !isReviewing },
  ];
  const rulesSheet = <CapablancaRulesSheet variant={variant} visible={rulesOpen} onClose={() => setRulesOpen(false)} />;
  const preset = TIME_CONTROLS.find((t) => t.initialSeconds === match.timeControl.initialSeconds && t.incrementSeconds === match.timeControl.incrementSeconds);
  const title = `Online · ${capablancaVariantName(variant)}${preset ? ` · ${preset.label}` : ''}`;

  const board = (squareSize?: number) => (
    <ChessBoard
      key={boardKey}
      fen={displayFen}
      onMove={handleMove}
      disabled={boardDisabled}
      orientation={myColor}
      lastMove={displayLastMove}
      enableAnnotations
      capablanca={variant}
      geometry={CAPABLANCA_GEOMETRY}
      {...(squareSize !== undefined ? { squareSizeOverride: squareSize } : {})}
    />
  );

  if (isLandscapeWindow(window.width, window.height)) {
    const layout = capablancaLandscapeLayout(window, insets, CAPABLANCA_GEOMETRY.files, CAPABLANCA_GEOMETRY.ranks);
    const clock = (c: PieceColor) => (
      <ClockText
        store={clockStore}
        color={c}
        label={sideLabel(c)}
        showTime={hasClock}
        maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}
        style={[styles.clock, styles.clockLandscape, turn === c && gameOver === null && styles.clockActive]}
      />
    );
    return (
      <CapablancaLandscapeView
        layout={layout}
        insets={insets}
        title={title}
        onExit={handleMenu}
        clocks={[clock(opponentColor), clock(myColor)]}
        captured={[captured(opponentColor, true), captured(myColor, true)]}
        statusText={statusText}
        statusOver={gameOver !== null}
        reviewing={isReviewing}
        moves={plies.map((p) => p.move.san)}
        selectedIndex={selectedMoveIndex}
        autoScroll={!isReviewing}
        onSelectMove={selectMove}
        buttons={buttons}
        board={board(layout.squareSize)}
        overlays={rulesSheet}
      />
    );
  }

  // Portrait only for the instant before the lock turns the window (or where no lock exists): the same game, stacked.
  return (
    <View style={styles.container}>
      <ScreenHeader title="Online Game" subtitle={capablancaVariantName(variant)} onBack={handleMenu} backLabel="‹ Menu" />
      <MoveListStrip moves={plies.map((p) => ({ san: p.move.san }))} selectedIndex={selectedMoveIndex} autoScroll={!isReviewing} onSelectMove={selectMove} />
      <GameScreenBody
        bottomBar={
          <View style={styles.controlsWrap}>
            <GameControlBar items={buttons.filter((b) => !b.disabled).map((b) => ({ key: b.key, label: b.label, onPress: b.onPress }))} />
            {rulesSheet}
          </View>
        }
      >
        <Text style={[styles.status, gameOver !== null && styles.statusOver]} testID="capablanca-status">
          {statusText}
        </Text>
        <View style={styles.playerRow}>
          <ClockText store={clockStore} color={opponentColor} label={sideLabel(opponentColor)} showTime={hasClock} style={[styles.clock, turn === opponentColor && gameOver === null && styles.clockActive]} />
          {captured(opponentColor)}
        </View>
        {board()}
        <View style={styles.playerRow}>
          <ClockText store={clockStore} color={myColor} label={sideLabel(myColor)} showTime={hasClock} style={[styles.clock, turn === myColor && gameOver === null && styles.clockActive]} />
          {captured(myColor)}
        </View>
      </GameScreenBody>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    controlsWrap: { position: 'relative' },
    message: { fontSize: 15, color: colors.text, textAlign: 'center', margin: 16 },
    exitButton: { alignSelf: 'center', paddingVertical: 10, paddingHorizontal: 22, borderRadius: 8, backgroundColor: colors.buttonBackground },
    exitButtonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
    status: { fontSize: 16, fontWeight: '600', color: colors.text, textAlign: 'center', marginBottom: 6 },
    statusOver: { color: colors.accent },
    playerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch', paddingHorizontal: 8, marginVertical: 4 },
    clock: { fontSize: 16, fontWeight: '600', color: colors.text, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6 },
    clockActive: { backgroundColor: colors.buttonBackground, color: '#fff' },
    clockLandscape: { fontSize: 15, paddingHorizontal: 6, textAlign: 'center', borderWidth: 1, borderColor: colors.border },
  });
}
