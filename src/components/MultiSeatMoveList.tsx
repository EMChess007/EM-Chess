import { memo, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { Text } from './AppText';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES } from '../logic/multiSeatBoardView';
import type { LogEntry } from '../logic/multiSeatGame';
import { seatStatusText } from '../logic/multiSeatUi';

/** The text of an entry that is not a move names its seat: "Blue skips", "Blue eliminated: checkmated". */
function textOf(entry: LogEntry): string {
  if (entry.kind === 'move') return entry.text;
  return `${MULTI_SEAT_NAMES[entry.seat]} ${entry.kind === 'passed' ? 'skips' : seatStatusText(entry)}`;
}

/**
 * The moves of a multi-seat game, in one line that scrolls (command #89). A round is numbered when the turn has come round to a seat at or before the last one, whoever is still in; each entry
 * carries its seat's colour as a dot, because Yellow as a text colour cannot be read on a light page. Not `MoveListStrip`: that one numbers pairs of moves and opens a position on a tap.
 */
function MultiSeatMoveList({ log }: { log: readonly LogEntry[] }) {
  const styles = createStyles(useAppColors());
  const scrollRef = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [log.length]);

  let round = 0;
  let previous = Infinity;
  return (
    <ScrollView ref={scrollRef} horizontal testID="move-list" style={styles.container} contentContainerStyle={styles.content} showsHorizontalScrollIndicator={false}>
      {log.length === 0 && <Text style={styles.empty}>No moves yet</Text>}
      {log.map((entry, i) => {
        const turn = entry.kind !== 'eliminated';
        const opensRound = turn && entry.seat <= previous;
        if (opensRound) round++;
        if (turn) previous = entry.seat;
        return (
          <View key={i} style={styles.entry}>
            {opensRound && <Text style={styles.number}>{round}.</Text>}
            <View style={[styles.dot, { backgroundColor: MULTI_SEAT_COLORS[entry.seat] }]} />
            <Text style={[styles.text, entry.kind !== 'move' && styles.event]}>{textOf(entry)}</Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

export default memo(MultiSeatMoveList);

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flexGrow: 0, flexShrink: 0, backgroundColor: colors.mode === 'dark' ? '#1a1712' : '#faf6ee', borderBottomWidth: 1, borderBottomColor: colors.border },
    content: { alignItems: 'center', minHeight: 32, paddingHorizontal: 10, paddingVertical: 4, gap: 10 },
    empty: { fontSize: 13, color: colors.textSecondary },
    entry: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    number: { fontSize: 13, color: colors.textSecondary },
    dot: { width: 8, height: 8, borderRadius: 4 },
    text: { fontSize: 13, color: colors.text },
    event: { fontStyle: 'italic', color: colors.textSecondary },
  });
}
