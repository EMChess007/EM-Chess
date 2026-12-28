import { useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import MultiSeatBoard from '../components/MultiSeatBoard';
import ScreenHeader from '../components/ScreenHeader';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { gameFrom, moveText, parsePosition, playMove, startGame, type Applied, type Move, type MultiSeatEvent, type MultiSeatState } from '../logic/multiSeat';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES, boardWidthFor } from '../logic/multiSeatBoardView';

type PreviewSeats = 3 | 5 | 6;
const BOARDS: readonly PreviewSeats[] = [3, 5, 6];

interface NamedPosition {
  readonly name: string;
  readonly position: string | null;
}

const START: NamedPosition = { name: 'Start', position: null };
/** The bishop on 0b2 goes through the centre into every other half. */
const centreOf = (seats: PreviewSeats): NamedPosition => ({
  name: 'Centre',
  position: `${Array.from({ length: seats }, (_, seat) => `8/8/${seat === 0 ? '1,0B,6' : '8'}/4,${seat}K,3`).join('|')} 0 - - - 0`,
});

/** The positions the phone check needs, each one move away from what it shows (position strings: MULTISEAT_SPEC.md section 12). */
const THREE_PLAYER_POSITIONS: readonly NamedPosition[] = [
  START,
  centreOf(3),
  // the pawn on 1b2 promotes on 1b1, or on 1a1 by taking the rook
  { name: 'Promotion', position: '8/8/8/4,0K,3|8/8/1,0P,6/1R,3,1K,3|8/8/8/4,2K,3 0 - - - 0' },
  // 0d1-1e1 is mate: seat 1's pieces turn grey
  { name: 'Mate in 1', position: '8/8/5,0P,0P,0P/3,0R,2,0K,1|8/1N,7/5,1P,1P,1P/6,1K,1|8/8/5,2P,2P,2P/3,2R,2,2K,1 0 - - - 0' },
];
const positionsOf = (seats: PreviewSeats): readonly NamedPosition[] => (seats === 3 ? THREE_PLAYER_POSITIONS : [START, centreOf(seats)]);

interface Preview {
  readonly state: MultiSeatState;
  readonly lastMove: Move | null;
  /** Moves as the engine writes them, and what followed from them. */
  readonly lines: readonly string[];
}

function open(seats: PreviewSeats, index: number): Preview {
  const position = positionsOf(seats)[index].position;
  const parsed = position === null ? null : parsePosition(position);
  return { state: parsed ? gameFrom(parsed).state : startGame(seats), lastMove: null, lines: [] };
}

function textOf(event: MultiSeatEvent): string {
  switch (event.kind) {
    case 'move':
      return moveText(event.move);
    case 'passed':
      return `(${MULTI_SEAT_NAMES[event.seat]} has no move: passed)`;
    case 'eliminated':
      return `(${MULTI_SEAT_NAMES[event.seat]} is out: ${event.reason})`;
    case 'gameOver':
      return `(game over: ${event.result.reason})`;
  }
}

const statusOf = (state: MultiSeatState): string =>
  state.result
    ? `Game over: ${state.result.winners.map((seat) => MULTI_SEAT_NAMES[seat]).join(', ')} ${state.result.reason === 'lastStanding' ? 'wins' : `draw (${state.result.reason})`}`
    : `${MULTI_SEAT_NAMES[state.turn]} to move (seat ${state.turn})`;

interface MultiSeatPreviewScreenProps {
  onBack: () => void;
}

/**
 * THE MULTI-PLAYER BOARDS' PREVIEW (command #88, 5 and 6 players since #94; More > Diagnostics > Multi-player boards, like the Piece gallery: for checking on a real phone, not a game). One person
 * plays all the seats on the real rules engine; nothing is saved, there is no clock and no bot. The whole board in portrait, without the game screen's zoom.
 */
export default function MultiSeatPreviewScreen({ onBack }: MultiSeatPreviewScreenProps) {
  const styles = createStyles(useAppColors());
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [seats, setSeats] = useState<PreviewSeats>(3);
  const [position, setPosition] = useState(0);
  const [viewSeat, setViewSeat] = useState(0);
  const [{ state, lastMove, lines }, setPreview] = useState<Preview>(() => open(3, 0));

  const load = (index: number) => {
    setPosition(index);
    setPreview(open(seats, index));
  };
  const openBoard = (next: PreviewSeats) => {
    setSeats(next);
    setPosition(0);
    setViewSeat(0);
    setPreview(open(next, 0));
  };
  const handleMove = (move: Move) => {
    const applied: Applied = playMove(state, move);
    setPreview({ state: applied.state, lastMove: move, lines: [...lines, ...applied.events.map(textOf)] });
  };

  const width = boardWidthFor(seats, window.width - insets.left - insets.right, window.height - insets.top - insets.bottom);
  const chip = (label: string, active: boolean, onPress: () => void, testID: string) => (
    <Pressable key={label} style={[styles.chip, active && styles.chipActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }} testID={testID}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={styles.container} testID="multi-seat-preview">
      <ScreenHeader title="Multi-player boards" onBack={onBack} backLabel="‹ Back" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.statusRow}>
          <View style={[styles.seatDot, { backgroundColor: MULTI_SEAT_COLORS[state.turn] }]} />
          <Text style={styles.status} testID="multi-seat-status">
            {statusOf(state)}
          </Text>
        </View>
        <MultiSeatBoard state={state} viewSeat={viewSeat} width={width} lastMove={lastMove} onMove={handleMove} />
        <View style={styles.controls}>
          <Text style={styles.label}>Players</Text>
          <View style={styles.row}>{BOARDS.map((count) => chip(String(count), count === seats, () => openBoard(count), `players-${count}`))}</View>
          <Text style={styles.label}>View as seat</Text>
          <View style={styles.row}>
            {Array.from({ length: seats }, (_, seat) => chip(`${seat} ${MULTI_SEAT_NAMES[seat]}`, seat === viewSeat, () => setViewSeat(seat), `view-seat-${seat}`))}
          </View>
          <Text style={styles.label}>Position</Text>
          <View style={styles.row}>
            {positionsOf(seats).map(({ name }, index) => chip(name, index === position, () => load(index), `position-${index}`))}
            {chip('Reset', false, () => load(position), 'reset')}
          </View>
          <Text style={styles.label}>Moves</Text>
          <Text style={styles.moves} testID="multi-seat-moves" selectable>
            {lines.length === 0 ? 'None yet' : lines.join('  ')}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { paddingBottom: 32, gap: 8 },
    statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
    seatDot: { width: 14, height: 14, borderRadius: 7 },
    status: { fontSize: 15, fontWeight: '600', color: colors.text, flexShrink: 1 },
    controls: { paddingHorizontal: 16, gap: 6 },
    label: { fontSize: 12, color: colors.textSecondary },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: colors.buttonBackground, alignItems: 'center', justifyContent: 'center' },
    chipActive: { backgroundColor: colors.buttonBackground },
    chipText: { fontSize: 13, fontWeight: '600', color: colors.text },
    chipTextActive: { color: '#fff' },
    moves: { fontSize: 13, color: colors.text },
  });
}
