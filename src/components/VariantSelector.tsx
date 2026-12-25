import { StyleSheet, View } from 'react-native';
import { Pressable } from './AppPressable';
import { Text } from './AppText';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import { FOUR_SEAT_GAMES, MULTI_SEAT_GAMES, type SeatGame } from '../logic/onlineGames';
import { LOCAL_ONLY_VARIANTS } from '../logic/localOnlyVariants';

export type GameVariant =
  | 'classic'
  | 'chess960'
  | 'kingOfTheHill'
  | 'threeCheck'
  | 'setupChess'
  | 'fogOfWar'
  | 'giveaway'
  | 'atomic'
  | 'duckChess'
  | 'spellChess'
  | 'horde'
  | 'racingKings'
  | 'torpedo'
  | 'knightmate'
  | 'crazyhouse'
  | 'capablanca'
  | 'capablancaRandom';

interface VariantSelectorProps<T extends GameVariant | SeatGame = GameVariant> {
  value: T;
  onChange: (variant: T) => void;
  /** Hides specific variants from the row — e.g. Tournaments excludes 'setupChess' for now (see
   * its own screen for why), since blind-setup-per-match doesn't have a settled design yet. */
  excludeVariants?: GameVariant[];
  /** Adds 3 Player Chess and then the four 4-seat games (logic/onlineGames.ts) after the 2-player chips, by number of players: Quick Match and Challenge a Friend (commands #35, #93, #93b). */
  includeFourSeat?: boolean;
}

// A label may embed a literal "\n" at its preferred break point (Text renders it as a forced
// line break) — these chips auto-width to their content rather than sharing equal width, so
// automatic word-wrap can't be trusted to land in a good spot once a label gets long. Without a
// "\n", a label just wraps naturally (fine for anything short enough to not need one). Add a
// break point the same way for any future variant with a long name.
const OPTIONS: { value: GameVariant; label: string }[] = [
  { value: 'classic', label: 'Classic' },
  { value: 'chess960', label: 'Chess960' },
  { value: 'kingOfTheHill', label: 'King of the\nHill' },
  { value: 'threeCheck', label: 'Three-\nCheck' },
  { value: 'setupChess', label: 'Setup\nChess' },
  { value: 'fogOfWar', label: 'Fog of\nWar' },
  { value: 'giveaway', label: 'Giveaway' },
  { value: 'atomic', label: 'Atomic' },
  { value: 'duckChess', label: 'Duck\nChess' },
  { value: 'spellChess', label: 'Spell\nChess' },
  { value: 'horde', label: 'Horde' },
  { value: 'racingKings', label: 'Racing\nKings' },
  { value: 'torpedo', label: 'Torpedo' },
  { value: 'knightmate', label: 'Knightmate' },
  { value: 'crazyhouse', label: 'Crazyhouse' },
  { value: 'capablanca', label: 'Capablanca' },
  { value: 'capablancaRandom', label: 'Capablanca\nRandom' },
];

/** Every 2-player variant id, in the selector's order: what `playMenuIds.dom.test.tsx` walks so a new variant cannot reach the selector without a Play-menu row and its testID (command #66). */
export const TWO_PLAYER_VARIANT_IDS: readonly GameVariant[] = OPTIONS.map((o) => o.value);

/** The 2-player variants a bot or the server can play today: every one except LOCAL_ONLY_VARIANTS. The Bots card and every online selector offer exactly these. */
export const ONLINE_VARIANT_IDS: readonly GameVariant[] = TWO_PLAYER_VARIANT_IDS.filter((v) => !LOCAL_ONLY_VARIANTS.includes(v));

/** Mutually-exclusive Classic / Chess960 / King of the Hill / Three-Check / Setup Chess picker —
 * shared by every online setup screen that used to be a plain Chess960 checkbox
 * (OnlineTimeControlSelectScreen, ChallengeScreen, TournamentScreen), since a game is exactly one
 * of these, never a combination. */
export default function VariantSelector<T extends GameVariant | SeatGame = GameVariant>({ value, onChange, excludeVariants, includeFourSeat = false }: VariantSelectorProps<T>) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  // Every user of this selector is an ONLINE setup screen: a Local-only variant (no server support yet) is never offered here.
  const online = OPTIONS.filter((o) => !LOCAL_ONLY_VARIANTS.includes(o.value));
  const twoPlayer: { value: GameVariant | SeatGame; label: string }[] = excludeVariants ? online.filter((o) => !excludeVariants.includes(o.value)) : online;
  const options = includeFourSeat ? [...twoPlayer, ...MULTI_SEAT_GAMES, ...FOUR_SEAT_GAMES] : twoPlayer;
  return (
    <View style={styles.row}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          // aria-selected: the chosen chip is announced (TalkBack) and is `selected` in the Android tree, which is how the e2e harness sees that a tap on a chip landed (command #62)
          <Pressable key={option.value} accessibilityLabel={option.label.replaceAll('\n', ' ')} aria-selected={selected} style={[styles.chip, selected && styles.chipSelected]} onPress={() => onChange(option.value as T)}>
            <Text style={[styles.chipText, selected && styles.chipTextSelected]} numberOfLines={2}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function createStyles(colors: AppColors) {
  const isDark = colors.mode === 'dark';
  return StyleSheet.create({
    row: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chip: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 20,
      backgroundColor: isDark ? '#3a3120' : '#f0d9b5',
      borderWidth: 1,
      borderColor: isDark ? '#6b5a3a' : '#b58863',
      // Chips on the same wrapped line stretch to match the tallest one (default alignItems:
      // 'stretch' on `row`) — without these, a shorter single-line chip's text sits at the top of
      // that taller shared height instead of centering in it, same bug as PlayModeSelectScreen's
      // subButton.
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipSelected: {
      backgroundColor: colors.buttonBackground,
      borderColor: colors.buttonBackground,
    },
    chipText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text,
      textAlign: 'center',
    },
    chipTextSelected: {
      color: '#fff',
    },
  });
}
