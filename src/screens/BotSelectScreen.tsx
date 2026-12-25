import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import ScreenHeader from '../components/ScreenHeader';
import { BOT_CATEGORIES, getBotsByCategory } from '../logic/bots';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { AVAILABLE_ENGINES, getEngineIdForElo, getEngineName } from '../logic/engines';
import { heuristicBotLabel } from '../logic/heuristicBots';
import type { BotPersonality } from '../types/bot';

interface BotSelectScreenProps {
  onSelect: (bot: BotPersonality) => void;
  onBack: () => void;
  chess960?: boolean;
  kingOfTheHill?: boolean;
  threeCheck?: boolean;
  setupChess?: boolean;
  fogOfWar?: boolean;
  giveaway?: boolean;
  atomic?: boolean;
  duckChess?: boolean;
  /** Overrides the subtitle (4 Player Chess shows which seat the bot is for). */
  subtitle?: string;
  /** When set, shown instead of the engine name on every card and the custom-engine section is hidden: used by modes whose bots are
   * heuristics rather than Stockfish (4 Player Chess), where an engine name would be wrong. */
  engineLabel?: string;
  spellChess?: boolean;
  horde?: boolean;
  racingKings?: boolean;
  torpedo?: boolean;
  knightmate?: boolean;
  crazyhouse?: boolean;
}

/** A placeholder ELO shown for custom-engine cards — irrelevant to actual play, since
 * `engineId` overrides the normal ELO->engine mapping (see getEngineIdForElo). */
const CUSTOM_ENGINE_BOT_ELO = 1500;

function toCustomEngineBot(engineId: string, engineName: string): BotPersonality {
  return {
    id: `custom-bot-${engineId}`,
    name: engineName,
    elo: CUSTOM_ENGINE_BOT_ELO,
    category: 'custom',
    engineId,
  };
}

export default function BotSelectScreen({
  onSelect,
  onBack,
  chess960,
  kingOfTheHill,
  threeCheck,
  setupChess,
  fogOfWar,
  giveaway,
  atomic,
  duckChess,
  subtitle,
  engineLabel,
  spellChess,
  horde,
  racingKings,
  torpedo,
  knightmate,
  crazyhouse,
}: BotSelectScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  const customEngines = AVAILABLE_ENGINES.filter((engine) => engine.isCustom);
  // One shared table (heuristicBots.ts): the bot card label AND whether "My Engines" is offered. Undefined = a UCI-engine variant.
  const heuristicLabel = heuristicBotLabel({ giveaway, atomic, duckChess, horde, racingKings, torpedo, knightmate, crazyhouse });
  const variantName = chess960
    ? 'Chess960'
    : kingOfTheHill
      ? 'King of the Hill'
      : threeCheck
        ? 'Three-Check'
        : setupChess
          ? 'Setup Chess'
          : fogOfWar
            ? 'Fog of War'
            : giveaway
              ? 'Giveaway'
              : atomic
                ? 'Atomic'
                : duckChess
                  ? 'Duck Chess'
                  : spellChess
                    ? 'Spell Chess'
                    : horde
                      ? 'Horde'
                      : racingKings
                        ? 'Racing Kings'
                        : torpedo
                          ? 'Torpedo'
                          : knightmate
                          ? 'Knightmate'
                          : crazyhouse
                          ? 'Crazyhouse'
                          : undefined;

  return (
    <View style={styles.container}>
      <ScreenHeader title="Select a Bot" subtitle={subtitle ?? variantName} onBack={onBack} />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {BOT_CATEGORIES.map(({ category, label }) => (
          <View key={category} style={styles.section}>
            <Text style={styles.sectionTitle}>{label}</Text>
            <View style={styles.cardList}>
              {getBotsByCategory(category).map((bot) => (
                <Pressable key={bot.id} style={styles.card} onPress={() => onSelect(bot)}>
                  <Text style={styles.cardName}>{bot.name}</Text>
                  <View style={styles.cardMeta}>
                    <Text style={styles.cardElo}>ELO {bot.elo}</Text>
                    {/* Which engine plays this bot is decided automatically from its ELO — see
                        getEngineIdForElo in src/logic/engines.ts — shown here only for
                        transparency, not as something to pick. */}
                    {/* Variants whose bot never uses a UCI engine (heuristicBots.ts) show their own bot's
                        name: naming Stockfish there would be wrong. */}
                    <Text style={styles.cardEngine}>{engineLabel ?? heuristicLabel ?? getEngineName(getEngineIdForElo(bot.elo))}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        ))}

        {customEngines.length > 0 && !engineLabel && !heuristicLabel && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>My Engines</Text>
            <View style={styles.cardList}>
              {customEngines.map((engine) => {
                const bot = toCustomEngineBot(engine.id, engine.name);
                return (
                  <Pressable key={bot.id} style={styles.card} onPress={() => onSelect(bot)}>
                    <Text style={styles.cardName}>{bot.name}</Text>
                    <Text style={styles.cardEngine}>Custom engine</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function createStyles(colors: AppColors) {
  const isDark = colors.mode === 'dark';
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    scrollContent: {
      padding: 16,
      paddingBottom: 32,
      gap: 20,
    },
    section: {
      gap: 10,
    },
    sectionTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.text,
    },
    cardList: {
      gap: 10,
    },
    card: {
      flexDirection: 'row',
      // the engine's name goes under the bot's when both do not fit on one line: a name is never split (command #91)
      flexWrap: 'wrap',
      columnGap: 12,
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 14,
      paddingHorizontal: 20,
      backgroundColor: isDark ? '#3a3120' : '#f0d9b5',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: isDark ? '#6b5a3a' : '#b58863',
    },
    cardName: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text,
    },
    cardMeta: {
      flexGrow: 1,
      flexShrink: 1,
      alignItems: 'flex-end',
      gap: 2,
    },
    cardElo: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    cardEngine: {
      fontSize: 11,
      color: colors.textSecondary,
    },
  });
}
