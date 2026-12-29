import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import RulesSheet from '../components/RulesSheet';
import ScreenHeader from '../components/ScreenHeader';
import SeatSetup from '../components/SeatSetup';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { MULTI_SEAT_COLORS, MULTI_SEAT_NAMES } from '../logic/multiSeatBoardView';
import type { SeatCount } from '../logic/multiSeat';
import { botsAvailable, withSeat, type MultiSeatSetup } from '../logic/multiSeatSetup';
import { BOTS_COMING_SOON, MULTI_SEAT_SUBTITLE, multiSeatIntro, multiSeatRules, multiSeatTitle } from '../logic/multiSeatUi';

interface MultiSeatSetupScreenProps {
  /** The choices live in App's navigation state, so they survive the trip to the bot roster and to the time control. */
  setup: MultiSeatSetup;
  onChange: (setup: MultiSeatSetup) => void;
  /** Opens the app's "Select a Bot" roster for this seat; App stores the pick and returns here. */
  onPickBot: (seat: number) => void;
  onContinue: () => void;
  onBack: () => void;
}

/** 3, 5 or 6 Player Chess (as many as the setup has seats): who plays each seat (commands #91, #94). The same setup as the 4 Player games (`SeatSetup`); then the time control. */
export default function MultiSeatSetupScreen({ setup, onChange, onPickBot, onContinue, onBack }: MultiSeatSetupScreenProps) {
  const styles = createStyles(useAppColors());
  const [rulesOpen, setRulesOpen] = useState(false);
  const seats = setup.length as SeatCount;
  const title = multiSeatTitle(seats);
  return (
    <View style={styles.container} testID="multi-seat-setup">
      <ScreenHeader title={title} subtitle={MULTI_SEAT_SUBTITLE} onBack={onBack} backLabel="‹ Back" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>{multiSeatIntro(seats)}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`How to play ${title}`} testID="how-to-play" style={styles.rulesButton} onPress={() => setRulesOpen(true)}>
          <Text style={styles.rulesButtonText}>How to play ›</Text>
        </Pressable>
        <SeatSetup
          seats={setup}
          noBots={botsAvailable(seats) ? undefined : BOTS_COMING_SOON}
          names={MULTI_SEAT_NAMES}
          colors={MULTI_SEAT_COLORS}
          onChange={(seat, controller) => onChange(withSeat(setup, seat, controller))}
          onPickBot={onPickBot}
          onContinue={onContinue}
        />
      </ScrollView>
      <RulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} game={title} sections={multiSeatRules(seats)} />
    </View>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 12 },
    intro: { fontSize: 13, color: colors.textSecondary },
    rulesButton: { alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    rulesButtonText: { fontSize: 14, fontWeight: '700', color: colors.text },
  });
}
