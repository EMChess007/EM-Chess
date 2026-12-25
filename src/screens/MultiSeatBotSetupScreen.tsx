import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import ScreenHeader from '../components/ScreenHeader';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { botDisplayName } from '../logic/fourPlayerBots';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES } from '../logic/multiSeatBoardView';
import { botSeatsOf, withHumanSeat, withSameLevel, type MultiSeatBotSetup } from '../logic/multiSeatBotGame';
import { THREE_PLAYER_TITLE } from '../logic/multiSeatUi';

interface MultiSeatBotSetupScreenProps {
  /** The choices live in App's navigation state, so they survive the trip to the bot roster and to the time control. */
  setup: MultiSeatBotSetup;
  onChange: (setup: MultiSeatBotSetup) => void;
  /** Opens the app's "Select a Bot" roster for this seat (for all of them when the level is shared: `withBotElo`). */
  onPickBot: (seat: number) => void;
  onContinue: () => void;
  onBack: () => void;
}

/** 3 Player Chess against bots (command #90): your colour, and a bot of the app's roster for each other seat, or one level for all. Then the time control. */
export default function MultiSeatBotSetupScreen({ setup, onChange, onPickBot, onContinue, onBack }: MultiSeatBotSetupScreenProps) {
  const styles = createStyles(useAppColors());
  const bots = botSeatsOf(setup);
  const botRow = (seat: number, title: string) => (
    <Pressable key={title} testID={`pick-bot-${seat}`} accessibilityLabel={`${title}: ${botDisplayName(setup.elos[seat])}, change`} style={styles.botRow} onPress={() => onPickBot(seat)}>
      <View style={styles.botText}>
        <Text style={styles.botSeat}>{title}</Text>
        <Text style={styles.botName}>{botDisplayName(setup.elos[seat])}</Text>
      </View>
      <Text style={styles.botElo}>ELO {setup.elos[seat]}</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
  return (
    <View style={styles.container} testID="multi-seat-bot-setup">
      <ScreenHeader title={THREE_PLAYER_TITLE} subtitle="vs bots" onBack={onBack} backLabel="‹ Back" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Your colour</Text>
        <View style={styles.colours}>
          {MULTI_SEAT_NAMES.slice(0, setup.elos.length).map((name, seat) => {
            const mine = seat === setup.humanSeat;
            return (
              <Pressable
                key={name}
                testID={`human-seat-${seat}`}
                accessibilityLabel={`Play ${name}${mine ? ', selected' : ''}`}
                accessibilityState={{ selected: mine }}
                style={[styles.colour, mine && styles.colourMine]}
                onPress={() => onChange(withHumanSeat(setup, seat))}
              >
                <View style={[styles.dot, { backgroundColor: MULTI_SEAT_COLORS[seat] }]} />
                <Text style={[styles.colourName, mine && styles.colourNameMine]}>{name}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.hint}>Red moves first, then the turn goes clockwise: Red, Blue, Yellow. Your army is always at the bottom.</Text>

        <Text style={styles.heading}>Bots</Text>
        <Pressable
          testID="same-level"
          accessibilityRole="checkbox"
          accessibilityLabel="Same level for both bots"
          accessibilityState={{ checked: setup.sameLevel }}
          style={styles.sameLevel}
          onPress={() => onChange(withSameLevel(setup, !setup.sameLevel))}
        >
          <View style={[styles.box, setup.sameLevel && styles.boxOn]}>{setup.sameLevel && <Text style={styles.tick}>✓</Text>}</View>
          <Text style={styles.sameLevelText}>Same level for both bots</Text>
        </Pressable>
        {setup.sameLevel ? botRow(bots[0], 'Both bots') : bots.map((seat) => botRow(seat, MULTI_SEAT_NAMES[seat]))}

        <Pressable testID="choose-time-control" style={styles.start} onPress={onContinue}>
          <Text style={styles.startText}>Choose time control</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

function createStyles(colors: AppColors) {
  const isDark = colors.mode === 'dark';
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 12 },
    heading: { fontSize: 17, fontWeight: '700', color: colors.text },
    hint: { fontSize: 13, color: colors.textSecondary },
    colours: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    colour: { flexGrow: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    colourMine: { backgroundColor: colors.buttonBackground },
    colourName: { fontSize: 15, fontWeight: '600', color: colors.text },
    colourNameMine: { color: '#fff' },
    dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: 'rgba(0,0,0,0.4)' },
    sameLevel: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
    box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.textSecondary, alignItems: 'center', justifyContent: 'center' },
    boxOn: { backgroundColor: colors.buttonBackground, borderColor: colors.buttonBackground },
    tick: { color: '#fff', fontSize: 14, fontWeight: '800' },
    sameLevelText: { flex: 1, fontSize: 15, color: colors.text },
    botRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 10,
      borderWidth: 1,
      backgroundColor: isDark ? '#3a3120' : '#f0d9b5',
      borderColor: isDark ? '#6b5a3a' : '#b58863',
    },
    botText: { flex: 1 },
    botSeat: { fontSize: 12, color: colors.textSecondary },
    botName: { fontSize: 16, fontWeight: '700', color: colors.text },
    botElo: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    chevron: { fontSize: 22, color: colors.textSecondary, marginTop: -2 },
    start: { paddingVertical: 15, borderRadius: 12, backgroundColor: colors.buttonBackground, alignItems: 'center', marginTop: 4 },
    startText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  });
}
