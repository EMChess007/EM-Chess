import { memo } from 'react';
import { StyleSheet, View, useWindowDimensions, type StyleProp, type TextStyle } from 'react-native';
// Three cards side by side: as on the 4 Player strip the text grows only a little with the system font scale, and it wraps rather than being cut.
import { DenseText as Text } from './AppText';
import { useNowValue } from './NowClock';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { seatOf, typeOf } from '../logic/multiSeat';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES } from '../logic/multiSeatBoardView';
import { isRunning, remainingMs } from '../logic/multiSeatClock';
import { capturedBy, materialOf, seatStatus, type CapturedPiece, type LocalGame } from '../logic/multiSeatGame';
import type { MultiOnlineView } from '../logic/multiSeatOnline';
import { awayText, cardWordLimit, gridWordLimit } from '../logic/multiSeatOnlineUi';
import { seatStatusText } from '../logic/multiSeatUi';
import { CLOCK_TENTHS_BELOW_MS, formatClock, shownClockMs } from '../logic/time';
import { shortenWords } from '../logic/wordFit';
import type { PieceShapeType } from './pieceArt';
import PieceIcon from './PieceIcon';

const SHAPE_OF_TYPE: readonly PieceShapeType[] = ['p', 'p', 'n', 'b', 'r', 'q', 'k'];
const TYPE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
const GREY = '#8f8f8f';
const CAPTURED_SIZE = 14;

type SeatGame = Pick<LocalGame, 'state' | 'clock' | 'log'>;
type SeatPresence = Pick<MultiOnlineView, 'seats' | 'seatsAt'>;

/** One seat's time. It alone subscribes to the clock instant (NowClock), so a tick re-renders this text and nothing else. */
function SeatTime({ game: { state, clock }, seat, style, lowStyle }: { game: SeatGame; seat: number; style: StyleProp<TextStyle>; lowStyle: StyleProp<TextStyle> }) {
  const running = isRunning(clock, state, seat);
  const text = useNowValue((now) => formatClock(shownClockMs((instant) => remainingMs(clock, state, seat, instant), running ? clock.since : null, now)));
  const low = useNowValue((now) => running && remainingMs(clock, state, seat, now) < CLOCK_TENTHS_BELOW_MS);
  return (
    <Text testID={`seat-time-${seat}`} style={[style, low && lowStyle]}>
      {text}
    </Text>
  );
}

/** "offline · 32s" under the name of a player who is away: it subscribes to the instant by itself, like the time. */
function SeatAway({ online: { seats, seatsAt }, seat, style }: { online: SeatPresence; seat: number; style: StyleProp<TextStyle> }) {
  const text = useNowValue((now) => awayText(seats[seat], seatsAt, now) ?? '');
  return text === '' ? null : (
    <Text testID={`seat-away-${seat}`} style={style}>
      {text}
    </Text>
  );
}

const describeCaptured = (captured: readonly CapturedPiece[]): string =>
  captured.map(({ piece, grey }) => `${grey ? 'grey ' : ''}${MULTI_SEAT_NAMES[seatOf(piece)]} ${TYPE_NAMES[typeOf(piece)]}`).join(', ');

/**
 * One card per seat (command #89): colour and name, the material it still has on the board, its time, what it is doing (to move, in check, skipped, eliminated and why) and what it has
 * captured, each piece in its owner's colour, grey when the owner was already out. Drawn inside a `NowProvider`; memoized on the game, so only a move re-renders the cards.
 *
 * `grid` (the side panel of 5 and 6 players, command #94): three smaller cards to a row, the material beside the time. The frame shows whose turn it is, so "to move" and "waiting" are only spoken.
 */
function MultiSeatSeatStrip({
  game,
  players,
  online,
  grid = false,
  panelWidth,
}: {
  grid?: boolean;
  /** Online with `grid`: the panel's width, dp, for how long a word of an account's name may be. */
  panelWidth?: number;
  game: SeatGame;
  /** Who plays each seat, against bots ("You", "Club Player") and online. */
  players?: readonly string[];
  /** Online: who is there, for the "offline" line of a player who is still in the game. */
  online?: SeatPresence;
}) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const window = useWindowDimensions();
  const { state, clock, log } = game;
  const wordLimit = panelWidth === undefined ? cardWordLimit(window.width, state.seats) : gridWordLimit(panelWidth);
  return (
    <View style={[styles.strip, grid && styles.grid]}>
      {Array.from({ length: state.seats }, (_, seat) => {
        const status = seatStatus(game, seat);
        const out = status.kind === 'eliminated';
        const current = !state.result && state.turn === seat;
        const material = materialOf(state, seat);
        const captured = capturedBy(log, seat);
        const away = !!online && !out && !state.result && online.seats[seat].kind === 'human' && !online.seats[seat].connected;
        const materialText = !out && (
          <Text testID={`seat-material-${seat}`} style={styles.material}>
            {material}
          </Text>
        );
        const time = clock.enabled && <SeatTime game={game} seat={seat} style={[styles.time, grid && styles.gridTime]} lowStyle={styles.timeLow} />;
        return (
          <View
            key={seat}
            testID={`seat-${seat}`}
            accessibilityLabel={`${MULTI_SEAT_NAMES[seat]}${players ? ` (${players[seat]})` : ''}${away ? ', offline' : ''}, ${seatStatusText(status)}${out ? '' : `, material ${material}`}${captured.length > 0 ? `, captured ${describeCaptured(captured)}` : ''}`}
            style={[styles.card, grid && styles.gridCard, current && { borderColor: MULTI_SEAT_COLORS[seat], borderWidth: 2, backgroundColor: colors.background }, out && styles.out]}
          >
            <View style={styles.topRow}>
              <View style={[styles.dot, { backgroundColor: out ? GREY : MULTI_SEAT_COLORS[seat] }]} />
              <Text style={styles.name}>{MULTI_SEAT_NAMES[seat]}</Text>
              {!grid && materialText}
            </View>
            {players && (
              <Text testID={`seat-player-${seat}`} style={[styles.player, grid && styles.gridPlayer]}>
                {online ? shortenWords(players[seat], wordLimit, grid ? 2 : 1) : players[seat]}
              </Text>
            )}
            {away && <SeatAway online={online} seat={seat} style={styles.away} />}
            {grid ? (
              <View style={styles.timeRow}>
                {time}
                {materialText}
              </View>
            ) : (
              time
            )}
            {!(grid && (status.kind === 'toMove' || status.kind === 'waiting')) && (
              <Text testID={`seat-status-${seat}`} style={[styles.status, grid && styles.gridStatus, status.kind === 'check' && styles.check]}>
                {seatStatusText(status)}
              </Text>
            )}
            <View style={styles.captured} testID={`seat-captured-${seat}`}>
              {captured.map(({ piece, grey }, i) => (
                <View key={i} style={styles.capturedPiece}>
                  <PieceIcon type={SHAPE_OF_TYPE[typeOf(piece)]} ink={{ fill: grey ? GREY : MULTI_SEAT_COLORS[seatOf(piece)], outline: 'rgba(0,0,0,0.85)' }} size={CAPTURED_SIZE} />
                </View>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export default memo(MultiSeatSeatStrip);

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    strip: { flexDirection: 'row', gap: 4, paddingHorizontal: 6, alignSelf: 'stretch' },
    card: { flex: 1, gap: 1, paddingVertical: 4, paddingHorizontal: 6, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    grid: { flexWrap: 'wrap', paddingHorizontal: 0 },
    gridCard: { flexGrow: 1, flexShrink: 1, flexBasis: '30%', gap: 0, paddingVertical: 2, paddingHorizontal: 4 },
    // The longest word of a bot's name ("Unbeatable") must fit on one line of the narrowest card (matrix screen game-six-player-names).
    gridPlayer: { fontSize: 10, marginHorizontal: -2 },
    gridTime: { fontSize: 15 },
    gridStatus: { fontSize: 10 },
    timeRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 4 },
    out: { opacity: 0.6 },
    topRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4 },
    dot: { width: 10, height: 10, borderRadius: 5 },
    name: { flexGrow: 1, flexShrink: 1, fontSize: 13, fontWeight: '700', color: colors.text },
    material: { fontSize: 13, fontWeight: '800', color: colors.text },
    player: { fontSize: 11, fontWeight: '600', color: colors.textSecondary },
    away: { fontSize: 11, fontWeight: '700', color: colors.danger, fontVariant: ['tabular-nums'] },
    time: { fontSize: 18, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
    timeLow: { color: colors.danger },
    status: { fontSize: 11, color: colors.textSecondary },
    check: { color: colors.danger, fontWeight: '700' },
    // The first line of captures has its place from the start, so a capture does not push the board down.
    captured: { flexDirection: 'row', flexWrap: 'wrap', minHeight: CAPTURED_SIZE },
    capturedPiece: { marginRight: -5 },
  });
}
