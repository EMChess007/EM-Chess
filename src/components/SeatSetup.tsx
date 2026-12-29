import { StyleSheet, View } from 'react-native';
import { Pressable } from './AppPressable';
import { Text } from './AppText';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { DEFAULT_BOT_ELO, type SeatController } from '../logic/fourPlayer/setup';
import { botDisplayName } from '../logic/fourPlayerBots';

interface SeatSetupProps {
  /** One controller per seat: any number of seats (4 for the 4 Player games, 3, 5 or 6 on the fused half-boards). */
  seats: readonly SeatController[];
  /** Set when no bot can play this game yet: every Bot switch is off, and this sentence says why (command #94). */
  noBots?: string;
  /** By seat, at least as many as there are seats. */
  names: readonly string[];
  colors: readonly string[];
  onChange: (seat: number, controller: SeatController) => void;
  /** Opens the app's regular "Select a Bot" roster for this seat. */
  onPickBot: (seat: number) => void;
  onContinue: () => void;
}

/**
 * Who plays each seat of a local multi-player game (the 4 Player games since command #35, 3 Player Chess since command #91): one card per seat, Human or a bot picked from the SAME named roster the
 * other modes use (Kiddo 400 … The Unbeatable 3000), then on to the time control. At least one seat must be a human. The screen around it (FourPlayerSetupScreen, MultiSeatSetupScreen) gives the
 * header, the words about the game and the rules sheet.
 */
export default function SeatSetup({ seats, noBots, names, colors: seatColors, onChange, onPickBot, onContinue }: SeatSetupProps) {
  const styles = createStyles(useAppColors());
  const startable = seats.some((controller) => controller.kind === 'human');
  return (
    <>
      {noBots !== undefined && (
        <Text testID="no-bots" style={styles.note}>
          {noBots}
        </Text>
      )}
      {seats.map((controller, seat) => {
        const name = names[seat];
        return (
          <View key={seat} testID={`seat-card-${seat}`} style={styles.seatCard}>
            <View style={styles.seatHeader}>
              <View style={[styles.dot, { backgroundColor: seatColors[seat] }]} />
              <Text style={styles.seatName}>{name}</Text>
              <View style={styles.toggle}>
                <Pressable
                  accessibilityLabel={`${name}: human`}
                  accessibilityState={{ selected: controller.kind === 'human' }}
                  style={[styles.toggleOption, controller.kind === 'human' && styles.toggleActive]}
                  onPress={() => onChange(seat, { kind: 'human' })}
                >
                  <Text style={[styles.toggleText, controller.kind === 'human' && styles.toggleTextActive]}>Human</Text>
                </Pressable>
                <Pressable
                  accessibilityLabel={`${name}: bot`}
                  accessibilityState={{ selected: controller.kind === 'bot', disabled: noBots !== undefined }}
                  disabled={noBots !== undefined}
                  style={[styles.toggleOption, controller.kind === 'bot' && styles.toggleActive, noBots !== undefined && styles.startDisabled]}
                  onPress={() => onChange(seat, controller.kind === 'bot' ? controller : { kind: 'bot', elo: DEFAULT_BOT_ELO })}
                >
                  <Text style={[styles.toggleText, controller.kind === 'bot' && styles.toggleTextActive]}>Bot</Text>
                </Pressable>
              </View>
            </View>
            {controller.kind === 'bot' && (
              <Pressable testID={`pick-bot-${seat}`} accessibilityLabel={`${name} bot: ${botDisplayName(controller.elo)}, change`} style={styles.botRow} onPress={() => onPickBot(seat)}>
                <Text style={styles.botName}>{botDisplayName(controller.elo)}</Text>
                <Text style={styles.botElo}>ELO {controller.elo}</Text>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
            )}
          </View>
        );
      })}

      {!startable && <Text style={styles.warning}>At least one seat must be a human.</Text>}
      <Pressable testID="choose-time-control" style={[styles.startButton, !startable && styles.startDisabled]} disabled={!startable} onPress={onContinue}>
        <Text style={styles.startText}>Choose time control</Text>
      </Pressable>
    </>
  );
}

function createStyles(colors: AppColors) {
  const isDark = colors.mode === 'dark';
  return StyleSheet.create({
    seatCard: { padding: 12, gap: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    // Both rows wrap: with very large text on a small window the switch (or the ELO) goes under the name, which is never split (command #91).
    seatHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
    dot: { width: 16, height: 16, borderRadius: 8 },
    seatName: { flexGrow: 1, flexShrink: 1, fontSize: 17, fontWeight: '700', color: colors.text },
    toggle: { flexDirection: 'row', borderRadius: 8, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
    toggleOption: { paddingVertical: 8, paddingHorizontal: 16, backgroundColor: colors.background },
    toggleActive: { backgroundColor: colors.buttonBackground },
    toggleText: { fontSize: 14, fontWeight: '600', color: colors.text },
    toggleTextActive: { color: '#fff' },
    botRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 10,
      borderWidth: 1,
      backgroundColor: isDark ? '#3a3120' : '#f0d9b5',
      borderColor: isDark ? '#6b5a3a' : '#b58863',
    },
    botName: { flexGrow: 1, flexShrink: 1, fontSize: 16, fontWeight: '700', color: colors.text },
    botElo: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    chevron: { fontSize: 22, color: colors.textSecondary, marginTop: -2 },
    note: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
    warning: { color: colors.danger, fontSize: 13, textAlign: 'center' },
    startButton: { paddingVertical: 15, borderRadius: 12, backgroundColor: colors.buttonBackground, alignItems: 'center', marginTop: 4 },
    startDisabled: { opacity: 0.4 },
    startText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  });
}
