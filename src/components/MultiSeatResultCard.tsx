import { StyleSheet, View } from 'react-native';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import type { MultiSeatState } from '../logic/multiSeat';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES } from '../logic/multiSeatBoardView';
import { resultNote, resultRows } from '../logic/multiSeatUi';
import { Text } from './AppText';

/** The final table of a multi-seat game: place, colour, how and when each seat went out, why the game ended. Nothing while the game goes on. `players`: who sat where, against bots. */
export default function MultiSeatResultCard({ state, players, narrow = false }: { state: MultiSeatState; players?: readonly string[]; /** In the side panel: no margins of its own. */ narrow?: boolean }) {
  const styles = createStyles(useAppColors());
  if (!state.result) return null;
  return (
    <View testID="result-card" style={[styles.card, narrow && styles.narrow]}>
      {resultRows(state).map((row) => (
        <View key={row.seat} testID={`result-row-${row.seat}`} style={styles.row}>
          <Text style={styles.place}>{row.place}.</Text>
          <View style={[styles.seatDot, { backgroundColor: MULTI_SEAT_COLORS[row.seat] }]} />
          <View style={styles.words}>
            <Text style={[styles.name, row.winner && styles.winner]}>
              {MULTI_SEAT_NAMES[row.seat]}
              {players ? ` (${players[row.seat]})` : ''}
            </Text>
            <Text style={styles.text}>{row.text}</Text>
          </View>
        </View>
      ))}
      <Text style={styles.note}>{resultNote(state.result.reason)}</Text>
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    card: { alignSelf: 'stretch', marginHorizontal: 16, padding: 10, gap: 4, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    narrow: { marginHorizontal: 0 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    place: { width: 20, fontSize: 14, color: colors.textSecondary },
    seatDot: { width: 10, height: 10, borderRadius: 5 },
    // name left, outcome right; in the narrow side panel (or with large text) the outcome goes under the name: side by side it was squeezed to a letter per line (command #97c)
    words: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: 8 },
    name: { maxWidth: '100%', fontSize: 14, color: colors.text },
    winner: { fontWeight: '800' },
    text: { maxWidth: '100%', fontSize: 13, color: colors.textSecondary },
    note: { fontSize: 11, color: colors.textSecondary, textAlign: 'center', marginTop: 2 },
  });
}
