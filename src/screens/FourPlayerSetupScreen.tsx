import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import ChaturajiRulesSheet from '../components/ChaturajiRulesSheet';
import ScreenHeader from '../components/ScreenHeader';
import SeatSetup from '../components/SeatSetup';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { SEAT_COLORS, SEAT_NAMES, withController, type FourVariant, type Seat, type SeatConfig } from '../logic/fourPlayer';
import { CHATURAJI_RULE_HINT, GIVEAWAY_RULE_HINT, variantIntro, variantModeLabel, variantTitle } from '../logic/fourPlayerVariant';

interface FourPlayerSetupScreenProps {
  /** 4 Player Chess ('ffa', the default) or 4 Player Giveaway: only the wording differs - who controls each seat is rules-agnostic. */
  variant?: FourVariant;
  /** The current choice for each seat. The setup state lives in App's navigation state (so it survives the trip to the bot picker). */
  seats: SeatConfig;
  onChange: (seats: SeatConfig) => void;
  /** Opens the app's regular "Select a Bot" roster for this seat; App stores the pick and returns here. */
  onPickBot: (seat: Seat) => void;
  onContinue: () => void;
  onBack: () => void;
}

/** Chooses who controls each of the four seats, a human at the device or a bot (`SeatSetup`, shared with 3 Player Chess). Then on to the time control. */
export default function FourPlayerSetupScreen({ variant = 'ffa', seats, onChange, onPickBot, onContinue, onBack }: FourPlayerSetupScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const [rulesOpen, setRulesOpen] = useState(false);

  return (
    <View style={styles.container}>
      <ScreenHeader title={variantTitle(variant)} subtitle={variantModeLabel(variant)} onBack={onBack} backLabel="‹ Back" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>{variantIntro(variant)}</Text>
        {variant === 'giveaway' && <Text style={styles.intro}>{GIVEAWAY_RULE_HINT}</Text>}
        {variant === 'chaturaji' && (
          <>
            <Text style={styles.intro}>{CHATURAJI_RULE_HINT}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="How to play Chaturaji" testID="how-to-play" style={styles.rulesButton} onPress={() => setRulesOpen(true)}>
              <Text style={styles.rulesButtonText}>How to play ›</Text>
            </Pressable>
          </>
        )}
        <SeatSetup
          seats={seats}
          names={SEAT_NAMES}
          colors={SEAT_COLORS}
          onChange={(seat, controller) => onChange(withController(seats, seat as Seat, controller))}
          onPickBot={(seat) => onPickBot(seat as Seat)}
          onContinue={onContinue}
        />
      </ScrollView>
      {variant === 'chaturaji' && <ChaturajiRulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} />}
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
