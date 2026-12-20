import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import ChessBoard from '../components/ChessBoard';
import GameScreenBody from '../components/GameScreenBody';
import MoveListStrip from '../components/MoveListStrip';
import LoadFailed from '../components/LoadFailed';
import ScreenHeader from '../components/ScreenHeader';
import { SERVER_UNREACHABLE_MESSAGE } from '../logic/loadError';
import { connectSocket, disconnectSocket } from '../api/socket';
import { emitWithin } from '../api/socketAck';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { initialCrazyhouseState } from '../logic/crazyhouse';
import { duckMoveNotation } from '../logic/duckChess';
import { initialSpellChessState, spellMoveNotation } from '../logic/spellChess';
import { THREE_CHECK_TARGET, getThreeCheckCounts } from '../logic/threeCheck';
import { playerClockText } from '../logic/time';
import type { Ack, GameOverPayload, SpectateStatePayload, SpectatorMovePayload } from '../types/multiplayer';
import type { PieceColor } from '../types/chess';
import { capablancaVariantOfFlags, type CapablancaServerMove } from '../logic/capablancaOnline';
import CapablancaSpectatorView from './CapablancaSpectatorView';

// A stable, module-level reference — see EngineVsEngineGameScreen's identical noopMove for why
// this matters even for a disabled, read-only board.
const noopMove = () => {};

interface SpectatorGameScreenProps {
  authToken: string | null;
  roomId: string;
  whiteUsername: string;
  blackUsername: string;
  onExit: () => void;
}

interface MoveRow {
  san: string;
}

export default function SpectatorGameScreen({ authToken, roomId, whiteUsername, blackUsername, onExit }: SpectatorGameScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);

  const [state, setState] = useState<SpectateStatePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gameOver, setGameOver] = useState<GameOverPayload | null>(null);
  const [moves, setMoves] = useState<MoveRow[]>([]);
  // Capablanca (C6a): the server's moves as reported (from / to / promotion / SAN): CapablancaSpectatorView replays them for the captured pieces.
  const [serverMoves, setServerMoves] = useState<CapablancaServerMove[]>([]);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const socket = connectSocket(authToken);

    setError(null);
    // With a deadline: an emit on a socket that never connects is never acknowledged, and this screen would stay blank for ever. Retry (reloadTick) asks again.
    emitWithin<Ack<{ state: SpectateStatePayload }>>(socket, 'spectate_game', { roomId }, (result) => {
      if (result.unreachable) {
        setError(SERVER_UNREACHABLE_MESSAGE);
        return;
      }
      const { ack } = result;
      if (!ack.ok) {
        setError(ack.error);
        return;
      }
      setState(ack.state);
      setServerMoves(ack.state.moves.map((m) => ({ from: m.from, to: m.to, promotion: m.promotion, san: m.san })));
      // Spectators always get the full true game (see SpectateStatePayload's own doc comment),
      // so `san` is only ever optional in the TYPE (it's shared with the redacted player-facing
      // shape) — never actually missing here; the fallback is just defensive.
      setMoves(
        ack.state.moves.map((m) => ({
          san: ack.state.isDuckChess
            ? duckMoveNotation({ san: m.san ?? '?', duck: m.duck })
            : ack.state.isSpellChess
              ? spellMoveNotation({ san: m.san ?? '?' }, m.spell ?? null)
              : (m.san ?? '?'),
        }))
      );
    });

    const handleSpectatorMove = (payload: SpectatorMovePayload) => {
      setState((prev) =>
        prev
          ? {
              ...prev,
              fen: payload.fen,
              turn: payload.turn,
              whiteMs: payload.whiteMs,
              blackMs: payload.blackMs,
              ...(payload.duckSquare !== undefined ? { duckSquare: payload.duckSquare } : {}),
              ...(payload.spellState !== undefined ? { spellState: payload.spellState } : {}),
              ...(payload.crazyhouse !== undefined ? { crazyhouse: payload.crazyhouse } : {}),
            }
          : prev
      );
      setServerMoves((prev) => [...prev, { from: payload.from, to: payload.to, promotion: payload.promotion, san: payload.san }]);
      // Duck Chess: where the duck went rides along with the move, "e4 @g6". Spell Chess: the cast (if any)
      // rides along the same way, via spellMoveNotation.
      setMoves((prev) => [
        ...prev,
        {
          san: payload.duck
            ? duckMoveNotation({ san: payload.san ?? '?', duck: payload.duck })
            : payload.spell
              ? spellMoveNotation({ san: payload.san ?? '?' }, payload.spell)
              : (payload.san ?? '?'),
        },
      ]);
    };
    const handleGameOver = (payload: GameOverPayload) => setGameOver(payload);

    socket.on('spectator_move', handleSpectatorMove);
    socket.on('game_over', handleGameOver);

    return () => {
      socket.off('spectator_move', handleSpectatorMove);
      socket.off('game_over', handleGameOver);
      socket.emit('stop_spectating', {});
      disconnectSocket();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, reloadTick]);

  const handleExit = () => {
    onExit();
  };

  if (error) {
    return (
      <View style={styles.container}>
        <ScreenHeader title="Spectate" onBack={handleExit} backLabel="‹ Back" />
        <View style={styles.centerRow}>
          {error === SERVER_UNREACHABLE_MESSAGE ? (
            <LoadFailed message={error} onRetry={() => setReloadTick((tick) => tick + 1)} />
          ) : (
            <Text style={styles.error}>{error}</Text>
          )}
        </View>
      </View>
    );
  }

  if (!state) {
    return (
      <View style={styles.container}>
        <ScreenHeader title="Spectate" onBack={handleExit} backLabel="‹ Back" />
      </View>
    );
  }

  // Capablanca C6a (command #82): a 10 x 8 game is drawn by its own landscape view (the capablanca adapter, no chess.js).
  const capablanca = capablancaVariantOfFlags(state);
  if (capablanca !== null) {
    return (
      <CapablancaSpectatorView
        variant={capablanca}
        state={state}
        serverMoves={serverMoves}
        gameOver={gameOver}
        whiteUsername={whiteUsername}
        blackUsername={blackUsername}
        onExit={handleExit}
      />
    );
  }

  const turn: PieceColor = state.turn;
  let statusText = `${turn === 'w' ? whiteUsername : blackUsername} to move`;
  if (gameOver) {
    statusText = gameOver.winner === null ? 'Draw' : `${gameOver.winner === 'w' ? whiteUsername : blackUsername} won`;
  }
  const checkCounts = state.isThreeCheck ? getThreeCheckCounts(moves) : null;

  return (
    <View style={styles.container}>
      <ScreenHeader title="Spectating" onBack={handleExit} backLabel="‹ Back" />
      <MoveListStrip moves={moves} selectedIndex={moves.length - 1} autoScroll onSelectMove={() => {}} />
      <GameScreenBody bottomBar={<View />} compact={state.isSpellChess || state.isCrazyhouse}>
        <Text style={styles.subtitle}>
          {whiteUsername} vs {blackUsername}
          {state.isChess960
            ? ' · Chess960'
            : state.isKingOfTheHill
              ? ' · King of the Hill'
              : state.isThreeCheck
                ? ' · Three-Check'
                : state.isSetupChess
                  ? ' · Setup Chess'
                  : state.isFogOfWar
                    ? ' · Fog of War'
                    : state.isGiveaway
                      ? ' · Giveaway'
                      : state.isAtomic
                        ? ' · Atomic'
                        : state.isDuckChess
                          ? ' · Duck Chess'
                          : state.isSpellChess
                            ? ' · Spell Chess'
                            : state.isHorde
                              ? ' · Horde'
                              : state.isRacingKings
                                ? ' · Racing Kings'
                                : state.isTorpedo
                                  ? ' · Torpedo'
                                  : state.isKnightmate
                                    ? ' · Knightmate'
                              : state.isCrazyhouse
                                ? ' · Crazyhouse'
                                : state.isFromPosition
                                  ? ' · From Position'
                                  : ''}
        </Text>
        <Text style={styles.status}>{statusText}</Text>

        <View style={styles.playerRow}>
          <Text style={[styles.clock, turn === 'b' && !gameOver && styles.clockActive]}>
            {playerClockText(blackUsername, state.blackMs, state.timeControl.initialSeconds)}
            {checkCounts ? ` · Checks: ${checkCounts.b}/${THREE_CHECK_TARGET}` : ''}
          </Text>
        </View>

        <ChessBoard
          fen={state.fen}
          onMove={noopMove}
          disabled
          enableAnnotations
          chess960={state.isChess960}
          kingOfTheHill={state.isKingOfTheHill}
          fogOfWar={state.isFogOfWar}
          giveaway={state.isGiveaway}
          atomic={state.isAtomic}
          duckChess={state.isDuckChess}
          duckSquare={state.duckSquare ?? null}
          spellChess={state.isSpellChess}
          horde={state.isHorde}
          racingKings={state.isRacingKings === true}
          torpedo={state.isTorpedo === true}
          knightmate={state.isKnightmate === true}
          crazyhouse={state.isCrazyhouse}
          crazyhouseState={state.crazyhouse ?? initialCrazyhouseState()}
          spellState={state.spellState ?? initialSpellChessState()}
        />

        <View style={styles.playerRow}>
          <Text style={[styles.clock, turn === 'w' && !gameOver && styles.clockActive]}>
            {playerClockText(whiteUsername, state.whiteMs, state.timeControl.initialSeconds)}
            {checkCounts ? ` · Checks: ${checkCounts.w}/${THREE_CHECK_TARGET}` : ''}
          </Text>
        </View>
      </GameScreenBody>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    subtitle: {
      fontSize: 13,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    status: {
      fontSize: 16,
      color: colors.text,
    },
    playerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    clock: {
      fontSize: 18,
      fontVariant: ['tabular-nums'],
      color: colors.text,
      paddingVertical: 4,
      paddingHorizontal: 14,
      borderRadius: 6,
    },
    clockActive: {
      fontWeight: '700',
      color: '#fff',
      backgroundColor: colors.buttonBackground,
    },
    centerRow: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
    },
    error: {
      color: colors.danger,
      fontSize: 14,
      textAlign: 'center',
    },
  });
}
