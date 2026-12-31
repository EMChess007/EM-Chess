import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Pressable } from '../components/AppPressable';
import { Text } from '../components/AppText';
import { appAlert } from '../components/AppAlert';
import { FitButton } from '../components/FitText';
import PlayVariantButton from '../components/PlayVariantButton';
import { FROM_POSITION_TEST_ID } from '../logic/playMenuIds';
import ScreenHeader from '../components/ScreenHeader';
import { type AppColors, useAppColors } from '../logic/colorSchemeHooks';
import type { FourVariant } from '../logic/fourPlayer';
import { variantTitle } from '../logic/fourPlayerVariant';
import { multiVariantTitle } from '../logic/multiSeatOnlineUi';
import type { MultiVariant } from '../logic/multiSeatWire';
import type { AuthUser } from '../types/auth';

interface PlayModeSelectScreenProps {
  onBack: () => void;
  onOnline: () => void;
  onChallengeFriend: () => void;
  onTournaments: () => void;
  onSpectate: () => void;
  onBotClassic: () => void;
  onBotChess960: () => void;
  onBotKingOfTheHill: () => void;
  onBotThreeCheck: () => void;
  onBotSetupChess: () => void;
  onBotFogOfWar: () => void;
  onBotGiveaway: () => void;
  onBotAtomic: () => void;
  onBotDuckChess: () => void;
  onBotSpellChess: () => void;
  onBotHorde: () => void;
  onBotCrazyhouse: () => void;
  onBotRacingKings: () => void;
  onBotTorpedo: () => void;
  onBotKnightmate: () => void;
  /** Capablanca (10 x 8) and Capablanca Random vs the bot (C4, command #79: logic/capablancaBot.ts). */
  onBotCapablanca: () => void;
  onBotCapablancaRandom: () => void;
  onLocalClassic: () => void;
  onLocalChess960: () => void;
  onLocalKingOfTheHill: () => void;
  onLocalThreeCheck: () => void;
  onLocalSetupChess: () => void;
  onLocalFogOfWar: () => void;
  onLocalGiveaway: () => void;
  onLocalAtomic: () => void;
  onLocalDuckChess: () => void;
  /**
   * THE "4 PLAYER VARIATIONS" CARD (command #35): four buttons, each opens that game's LOCAL setup (a human or a bot per seat) - there is no separate "Local" button. Everything ONLINE for these
   * games (Quick Match, Challenge a Friend with a room of up to four friends, Join by Code, Spectate) lives in the Online card.
   */
  onFourPlayer: () => void;
  onFourPlayerGiveaway: () => void;
  onChaturaji: () => void;
  /** Crazy Bughouse (two teams of two on two boards; a captured piece goes to your partner's pocket). */
  onBughouse: () => void;
  /** THE "MULTI PLAYER VARIATIONS" CARD (commands #91, #94), as the 4 Player one: 3, 5 or 6 Player Chess opens its LOCAL setup (a human or a bot per seat); online play is in the Online card. */
  onMultiSeat: (seats: 3 | 5 | 6) => void;
  /** Set while the player has left an online 3, 5 or 6 Player Chess game that is still going: offers "Return to your game". */
  onMultiSeatResume?: () => void;
  /** Which of the three that game is (the link names it). */
  multiSeatResumeVariant?: MultiVariant;
  /** Set while the player has left an online 4 Player game that is still going: offers "Return to your game". */
  onFourPlayerResume?: () => void;
  /** Which game that left online game is (the link names it). */
  fourPlayerResumeVariant?: FourVariant;
  /** Set while the player has left an online Crazy Bughouse game that is still going (or the app was restarted in one): offers "Return to your Crazy Bughouse game". */
  onBughouseResume?: () => void;
  onLocalSpellChess: () => void;
  onLocalHorde: () => void;
  onLocalCrazyhouse: () => void;
  onLocalRacingKings: () => void;
  onLocalTorpedo: () => void;
  onLocalKnightmate: () => void;
  /** Capablanca (10 x 8) and Capablanca Random: Local rows (Online / Challenge / Tournaments offer them through the shared online selector since C6a). */
  onLocalCapablanca: () => void;
  onLocalCapablancaRandom: () => void;
  onEngineVsEngineClassic: () => void;
  onEngineVsEngineChess960: () => void;
  onEngineVsEngineKingOfTheHill: () => void;
  onEngineVsEngineThreeCheck: () => void;
  onBoardEditor: () => void;
  /** "From Position" (command #50): the Board Editor with a FEN field, ending in Play from here (Local or vs Bot). */
  onFromPosition?: () => void;
  onImportPgn: () => void;
  authUser: AuthUser | null;
  onAuthPress: () => void;
}

/** The narrowest a mode button gets (dp); one with a wider word asks for more (`FitButton`). A narrower row wraps. */
const MIN_MODE_BUTTON_WIDTH = 96;

export default function PlayModeSelectScreen({
  onBack,
  onOnline,
  onChallengeFriend,
  onTournaments,
  onSpectate,
  onBotClassic,
  onBotChess960,
  onBotKingOfTheHill,
  onBotThreeCheck,
  onBotSetupChess,
  onBotFogOfWar,
  onBotGiveaway,
  onBotAtomic,
  onBotDuckChess,
  onBotSpellChess,
  onBotHorde,
  onBotCrazyhouse,
  onBotRacingKings,
  onBotTorpedo,
  onBotKnightmate,
  onBotCapablanca,
  onBotCapablancaRandom,
  onLocalClassic,
  onLocalChess960,
  onLocalKingOfTheHill,
  onLocalThreeCheck,
  onLocalSetupChess,
  onLocalFogOfWar,
  onLocalGiveaway,
  onLocalAtomic,
  onLocalDuckChess,
  onFourPlayer,
  onFourPlayerGiveaway,
  onChaturaji,
  onBughouse,
  onMultiSeat,
  onMultiSeatResume,
  multiSeatResumeVariant,
  onFourPlayerResume,
  fourPlayerResumeVariant = 'ffa',
  onBughouseResume,
  onLocalSpellChess,
  onLocalHorde,
  onLocalCrazyhouse,
  onLocalRacingKings,
  onLocalTorpedo,
  onLocalKnightmate,
  onLocalCapablanca,
  onLocalCapablancaRandom,
  onEngineVsEngineClassic,
  onEngineVsEngineChess960,
  onEngineVsEngineKingOfTheHill,
  onEngineVsEngineThreeCheck,
  onBoardEditor,
  onFromPosition,
  onImportPgn,
  authUser,
  onAuthPress,
}: PlayModeSelectScreenProps) {
  const colors = useAppColors();
  const styles = createStyles(colors);
  // Same login gate that used to live on the old menu's "Play Online" button — online
  // multiplayer needs a real account (matchmaking/rooms key off the session), unlike every
  // other mode on this screen. Spectating deliberately isn't gated the same way — it's read-only
  // and needs no account of its own.
  const requireLogin = (action: () => void) => () => {
    if (!authUser) {
      appAlert('Login required', 'You need to log in to play online.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log in / Sign up', onPress: onAuthPress },
      ]);
      return;
    }
    action();
  };
  const handleOnline = requireLogin(onOnline);
  const handleChallengeFriend = requireLogin(onChallengeFriend);
  const handleTournaments = requireLogin(onTournaments);

  return (
    <View style={styles.container}>
      <ScreenHeader title="Play" onBack={onBack} backLabel="‹ Menu" />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={[styles.categoryCard, styles.onlineCard]}>
          <Text style={styles.categoryTitle}>Online</Text>
          <Text style={styles.categorySubtitle}>Play live against another player - or with friends in a room (3, 5 or 6 Player Chess, 4 Player Chess, 4 Player Giveaway, Chaturaji, Crazy Bughouse)</Text>
          <View style={styles.subButtonRow}>
            <FitButton label="Quick Match" style={[styles.subButton, styles.onlineSubButton]} textStyle={styles.subButtonText} onPress={handleOnline} />
            <FitButton label="Challenge Friend" style={[styles.subButton, styles.onlineSubButton]} textStyle={styles.subButtonText} onPress={handleChallengeFriend} />
            <FitButton label="Tournaments" style={[styles.subButton, styles.onlineSubButton]} textStyle={styles.subButtonText} onPress={handleTournaments} />
          </View>
          <Pressable style={styles.spectateLink} onPress={onSpectate}>
            <Text style={styles.spectateLinkText}>Spectate a live game ›</Text>
          </Pressable>
        </View>

        <View style={styles.categoryCard}>
          <Text style={styles.categoryTitle}>Bots</Text>
          <Text style={styles.categorySubtitle}>Play against the computer</Text>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="bots" variant="classic" label="Classic" onPress={onBotClassic} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="chess960" label="Chess960" onPress={onBotChess960} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="kingOfTheHill" label="King of the Hill" onPress={onBotKingOfTheHill} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="bots" variant="threeCheck" label="Three-Check" onPress={onBotThreeCheck} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="setupChess" label="Setup Chess" onPress={onBotSetupChess} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="fogOfWar" label="Fog of War" onPress={onBotFogOfWar} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="bots" variant="giveaway" label="Giveaway" onPress={onBotGiveaway} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="atomic" label="Atomic" onPress={onBotAtomic} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="bots" variant="duckChess" label="Duck Chess" onPress={onBotDuckChess} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="spellChess" label="Spell Chess" onPress={onBotSpellChess} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="horde" label="Horde" onPress={onBotHorde} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="bots" variant="crazyhouse" label="Crazyhouse" onPress={onBotCrazyhouse} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="racingKings" label="Racing Kings" onPress={onBotRacingKings} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="torpedo" label="Torpedo" onPress={onBotTorpedo} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="knightmate" label="Knightmate" onPress={onBotKnightmate} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="bots" variant="capablanca" label="Capablanca" onPress={onBotCapablanca} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="bots" variant="capablancaRandom" label="Capablanca Random" onPress={onBotCapablancaRandom} style={[styles.subButton, styles.botSubButton]} textStyle={styles.subButtonText} />
          </View>
        </View>

        <View style={styles.categoryCard}>
          <Text style={styles.categoryTitle}>Local</Text>
          <Text style={styles.categorySubtitle}>Two players on the same device</Text>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="local" variant="classic" label="Classic" onPress={onLocalClassic} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="chess960" label="Chess960" onPress={onLocalChess960} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="kingOfTheHill" label="King of the Hill" onPress={onLocalKingOfTheHill} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="local" variant="threeCheck" label="Three-Check" onPress={onLocalThreeCheck} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="setupChess" label="Setup Chess" onPress={onLocalSetupChess} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="fogOfWar" label="Fog of War" onPress={onLocalFogOfWar} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="local" variant="giveaway" label="Giveaway" onPress={onLocalGiveaway} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="atomic" label="Atomic" onPress={onLocalAtomic} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="local" variant="duckChess" label="Duck Chess" onPress={onLocalDuckChess} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="spellChess" label="Spell Chess" onPress={onLocalSpellChess} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="horde" label="Horde" onPress={onLocalHorde} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="local" variant="crazyhouse" label="Crazyhouse" onPress={onLocalCrazyhouse} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="racingKings" label="Racing Kings" onPress={onLocalRacingKings} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="torpedo" label="Torpedo" onPress={onLocalTorpedo} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="knightmate" label="Knightmate" onPress={onLocalKnightmate} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
          </View>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="local" variant="capablanca" label="Capablanca" onPress={onLocalCapablanca} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="local" variant="capablancaRandom" label="Capablanca Random" onPress={onLocalCapablancaRandom} style={[styles.subButton, styles.localSubButton]} textStyle={styles.subButtonText} />
          </View>
        </View>

        <View style={styles.categoryCard} testID="four-player-variations-card">
          <Text style={styles.categoryTitle}>4 Player Variations</Text>
          <Text style={styles.categorySubtitle}>Four seats - each a person or a bot. Online play (quick match, a room for up to four friends) is in the Online card above</Text>
          <View style={styles.subButtonRow}>
            <FitButton accessibilityLabel="4 Player Chess" testID="four-player-chess-button" label="4 Player Chess" style={[styles.subButton, styles.multiPlayerSubButton]} textStyle={styles.subButtonText} onPress={onFourPlayer} />
            <FitButton accessibilityLabel="4 Player Giveaway" testID="four-player-giveaway-button" label="4 Player Giveaway" style={[styles.subButton, styles.multiPlayerSubButton]} textStyle={styles.subButtonText} onPress={onFourPlayerGiveaway} />
          </View>
          <View style={styles.subButtonRow}>
            <FitButton accessibilityLabel="Chaturaji" testID="chaturaji-button" label="Chaturaji" style={[styles.subButton, styles.multiPlayerSubButton]} textStyle={styles.subButtonText} onPress={onChaturaji} />
            <FitButton accessibilityLabel="Crazy Bughouse" testID="bughouse-button" label="Crazy Bughouse" style={[styles.subButton, styles.multiPlayerSubButton]} textStyle={styles.subButtonText} onPress={onBughouse} />
          </View>
          {onFourPlayerResume && fourPlayerResumeVariant !== undefined && (
            <Pressable accessibilityLabel={`Return to your ${variantTitle(fourPlayerResumeVariant)} game`} testID="four-player-resume" style={styles.spectateLink} onPress={onFourPlayerResume}>
              <Text style={styles.spectateLinkText}>Return to your {variantTitle(fourPlayerResumeVariant)} game ›</Text>
            </Pressable>
          )}
          {onBughouseResume && (
            <Pressable accessibilityLabel="Return to your Crazy Bughouse game" testID="bughouse-resume" style={styles.spectateLink} onPress={onBughouseResume}>
              <Text style={styles.spectateLinkText}>Return to your Crazy Bughouse game ›</Text>
            </Pressable>
          )}
        </View>

        <View style={styles.categoryCard} testID="multi-player-variations-card">
          <Text style={styles.categoryTitle}>Multi Player Variations</Text>
          <Text style={styles.categorySubtitle}>Three, five or six armies on one many-sided board - the last player standing wins. With bots or friends on this phone; to play online, use the Online card above</Text>
          <View style={styles.subButtonRow}>
            <FitButton accessibilityLabel="3 Player Chess" testID="three-player-chess-button" label="3 Player Chess" style={[styles.subButton, styles.multiPlayerSubButton]} textStyle={styles.subButtonText} onPress={() => onMultiSeat(3)} />
            <FitButton accessibilityLabel="5 Player Chess" testID="five-player-chess-button" label="5 Player Chess" style={[styles.subButton, styles.multiPlayerSubButton]} textStyle={styles.subButtonText} onPress={() => onMultiSeat(5)} />
            <FitButton accessibilityLabel="6 Player Chess" testID="six-player-chess-button" label="6 Player Chess" style={[styles.subButton, styles.multiPlayerSubButton]} textStyle={styles.subButtonText} onPress={() => onMultiSeat(6)} />
          </View>
          {onMultiSeatResume && multiSeatResumeVariant !== undefined && (
            <Pressable accessibilityLabel={`Return to your ${multiVariantTitle(multiSeatResumeVariant)} game`} testID="multi-seat-resume" style={styles.spectateLink} onPress={onMultiSeatResume}>
              <Text style={styles.spectateLinkText}>Return to your {multiVariantTitle(multiSeatResumeVariant)} game ›</Text>
            </Pressable>
          )}
        </View>

        <View style={styles.categoryCard}>
          <Text style={styles.categoryTitle}>Engine vs Engine</Text>
          <Text style={styles.categorySubtitle}>Watch two engines play each other automatically</Text>
          <View style={styles.subButtonRow}>
            <PlayVariantButton card="engine" variant="classic" label="Classic" onPress={onEngineVsEngineClassic} style={[styles.subButton, styles.engineSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="engine" variant="chess960" label="Chess960" onPress={onEngineVsEngineChess960} style={[styles.subButton, styles.engineSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="engine" variant="kingOfTheHill" label="King of the Hill" onPress={onEngineVsEngineKingOfTheHill} style={[styles.subButton, styles.engineSubButton]} textStyle={styles.subButtonText} />
            <PlayVariantButton card="engine" variant="threeCheck" label="Three-Check" onPress={onEngineVsEngineThreeCheck} style={[styles.subButton, styles.engineSubButton]} textStyle={styles.subButtonText} />
          </View>
        </View>

        <View style={styles.categoryCard}>
          <Text style={styles.categoryTitle}>Board Editor</Text>
          <Text style={styles.categorySubtitle}>Set up a custom position, then analyze it or play it</Text>
          <View style={styles.subButtonRow}>
            {onFromPosition && (
              <FitButton testID={FROM_POSITION_TEST_ID} label="From Position" style={[styles.subButton, styles.editorSubButton]} textStyle={styles.subButtonText} onPress={onFromPosition} />
            )}
            <FitButton label="Open Editor" style={[styles.subButton, styles.editorSubButton]} textStyle={styles.subButtonText} onPress={onBoardEditor} />
            <FitButton label="Import PGN" style={[styles.subButton, styles.editorSubButton]} textStyle={styles.subButtonText} onPress={onImportPgn} />
          </View>
        </View>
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
      gap: 16,
    },
    categoryCard: {
      padding: 20,
      backgroundColor: isDark ? '#3a3120' : '#f0d9b5',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: isDark ? '#6b5a3a' : '#b58863',
      gap: 4,
    },
    onlineCard: {
      backgroundColor: isDark ? '#1c2b3d' : '#dce8f8',
      borderColor: isDark ? '#3a6ea5' : '#1a5fb4',
    },
    categoryTitle: {
      fontSize: 20,
      fontWeight: '700',
      color: colors.text,
    },
    categorySubtitle: {
      fontSize: 13,
      color: colors.textSecondary,
      marginBottom: 8,
    },
    // Rows wrap (Android text-fit work): a button is never narrower than MIN_MODE_BUTTON_WIDTH, so on a narrow window or with large text the row breaks into two lines of
    // buttons instead of squeezing three labels into a width that holds none of them.
    subButtonRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginTop: 4,
    },
    subButton: {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: MIN_MODE_BUTTON_WIDTH,
      minWidth: MIN_MODE_BUTTON_WIDTH,
      paddingVertical: 14,
      paddingHorizontal: 6,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    onlineSubButton: {
      backgroundColor: isDark ? '#3a6ea5' : '#1a5fb4',
    },
    spectateLink: {
      marginTop: 10,
      alignSelf: 'center',
    },
    spectateLinkText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text,
      textDecorationLine: 'underline',
    },
    botSubButton: {
      backgroundColor: colors.accent,
    },
    localSubButton: {
      backgroundColor: colors.buttonBackground,
    },
    multiPlayerSubButton: {
      backgroundColor: '#8e24aa',
    },
    engineSubButton: {
      backgroundColor: '#8d6e00',
    },
    editorSubButton: {
      backgroundColor: colors.accent,
    },
    subButtonText: {
      color: '#fff',
      fontSize: 15,
      fontWeight: '600',
      textAlign: 'center',
    },
  });
}
