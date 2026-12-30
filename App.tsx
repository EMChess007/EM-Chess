import { useCallback, useEffect, useState } from 'react';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import { AppState, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setSessionExpiredHandler } from './src/api/client';
import type { GameVariant } from './src/components/VariantSelector';
import { notifyScreenTouch } from './src/logic/screenTouches';
import { clearActiveGame, loadResumableGame, saveActiveGame, touchActiveGame } from './src/api/activeGameStorage';
import type { ActiveOnlineGame } from './src/logic/activeGame';
import { capablancaVariantName, type CapablancaVariant } from './src/logic/capablancaGame';
import { clearAuthSession, loadAuthSession, type AuthSession } from './src/api/authStorage';
import AppAlertHost, { appAlert } from './src/components/AppAlert';
import BottomTabBar, { type MainTab } from './src/components/BottomTabBar';
import SideInsetsFrame from './src/components/SideInsetsFrame';
import { useAppFonts } from './src/components/useAppFonts';
import AchievementsScreen from './src/screens/AchievementsScreen';
import AnalysisScreen from './src/screens/AnalysisScreen';
import BoardSetupScreen from './src/screens/BoardSetupScreen';
import BotGameScreen from './src/screens/BotGameScreen';
import BotSelectScreen from './src/screens/BotSelectScreen';
import BotSetupChessFlowScreen from './src/screens/BotSetupChessFlowScreen';
import ChallengeScreen from './src/screens/ChallengeScreen';
import DailyPuzzleScreen from './src/screens/DailyPuzzleScreen';
import DiagnosticLogsScreen from './src/screens/DiagnosticLogsScreen';
import MultiSeatGameScreen from './src/screens/MultiSeatGameScreen';
import MultiSeatMatchmakingScreen from './src/screens/MultiSeatMatchmakingScreen';
import MultiSeatOnlineGameScreen from './src/screens/MultiSeatOnlineGameScreen';
import type { MultiMatchFoundPayload, MultiVariant } from './src/logic/multiSeatWire';
import MultiSeatPreviewScreen from './src/screens/MultiSeatPreviewScreen';
import MultiSeatSetupScreen from './src/screens/MultiSeatSetupScreen';
import { MULTI_SEAT_NAMES } from './src/logic/multiSeatBoardView';
import { defaultSetup, withSeat, type MultiSeatSetup } from './src/logic/multiSeatSetup';
import type { SeatCount } from './src/logic/multiSeat';
import { MULTI_SEAT_SUBTITLE, multiSeatTitle } from './src/logic/multiSeatUi';
import { restoreMultiSeatViewSetting } from './src/logic/multiSeatViewSettings';
import PieceGalleryScreen from './src/screens/PieceGalleryScreen';
import EngineSelectScreen from './src/screens/EngineSelectScreen';
import EngineVsEngineGameScreen from './src/screens/EngineVsEngineGameScreen';
import EngineVsEngineSetupScreen from './src/screens/EngineVsEngineSetupScreen';
import GameHistoryScreen from './src/screens/GameHistoryScreen';
import HomeScreen from './src/screens/HomeScreen';
import LeaderboardScreen from './src/screens/LeaderboardScreen';
import LocalGameScreen from './src/screens/LocalGameScreen';
import LocalSetupChessFlowScreen from './src/screens/LocalSetupChessFlowScreen';
import LoginScreen from './src/screens/LoginScreen';
import MatchmakingScreen from './src/screens/MatchmakingScreen';
import MoreScreen from './src/screens/MoreScreen';
import OpenSourceLicensesScreen from './src/screens/OpenSourceLicensesScreen';
import OnlineGameScreen from './src/screens/OnlineGameScreen';
import OnlineTimeControlSelectScreen from './src/screens/OnlineTimeControlSelectScreen';
import PgnImportScreen from './src/screens/PgnImportScreen';
import CapablancaReplayScreen from './src/screens/CapablancaReplayScreen';
import type { CapablancaReplay } from './src/logic/capablancaPgn';
import PlayModeSelectScreen from './src/screens/PlayModeSelectScreen';
import PuzzleRushScreen from './src/screens/PuzzleRushScreen';
import PuzzleTrainingScreen from './src/screens/PuzzleTrainingScreen';
import RatingHistoryScreen from './src/screens/RatingHistoryScreen';
import RegisterScreen from './src/screens/RegisterScreen';
import SetupChessOnlineScreen from './src/screens/SetupChessOnlineScreen';
import TournamentScreen from './src/screens/TournamentScreen';
import TournamentStandingsScreen from './src/screens/TournamentStandingsScreen';
import BughouseGameScreen from './src/screens/BughouseGameScreen';
import BughouseMatchmakingScreen from './src/screens/BughouseMatchmakingScreen';
import BughouseRoomScreen, { type BughouseRoomMode } from './src/screens/BughouseRoomScreen';
import { inviteCodeFromPath, timeControlOfMatch } from './src/logic/bughouseFriendRoomUi';
import BughouseOnlineGameScreen from './src/screens/BughouseOnlineGameScreen';
import BughouseSpectatorScreen from './src/screens/BughouseSpectatorScreen';
import type { BugMatchFoundPayload } from './src/logic/bughouse/wire';
import BughouseSetupScreen from './src/screens/BughouseSetupScreen';
import FourPlayerGameScreen from './src/screens/FourPlayerGameScreen';
import FourPlayerMatchmakingScreen from './src/screens/FourPlayerMatchmakingScreen';
import FourPlayerRoomScreen, { type FourPlayerRoomMode, type MultiSeatRoomMode } from './src/screens/FourPlayerRoomScreen';
import { fourVariantOfGame, isFourSeatGame, isMultiSeatGame, multiVariantOfGame } from './src/logic/onlineGames';
import { presetOrCustom } from './src/logic/timeControls';
import FourPlayerOnlineGameScreen from './src/screens/FourPlayerOnlineGameScreen';
import FourPlayerSpectatorScreen from './src/screens/FourPlayerSpectatorScreen';
import FourPlayerSetupScreen from './src/screens/FourPlayerSetupScreen';
import SpectateListScreen from './src/screens/SpectateListScreen';
import SpectatorGameScreen from './src/screens/SpectatorGameScreen';
import StreakScreen from './src/screens/StreakScreen';
import ThemeSelectScreen from './src/screens/ThemeSelectScreen';
import TimeControlSelectScreen from './src/screens/TimeControlSelectScreen';
import { restoreColorSchemeMode } from './src/logic/colorSchemeSettings';
import { useAppColors } from './src/logic/colorSchemeHooks';
import { restoreCustomEngines } from './src/logic/customEngines';
import { restoreCustomThemes } from './src/logic/customThemes';
import { restoreAchievements } from './src/logic/achievementStorage';
import { logDiagnostic, restoreDiagnosticLog } from './src/logic/diagnosticLog';
import { restorePortraitAtLaunch } from './src/logic/screenOrientationLock';
import { restoreRatings } from './src/logic/ratingStorage';
import { restoreRatingHistory } from './src/logic/ratingHistoryStorage';
import { restoreSoundSetting } from './src/logic/soundSettings';
import { recordAppOpen } from './src/logic/streakStorage';
import { restoreActiveThemes } from './src/logic/themeSettings';
import type { BotPersonality } from './src/types/bot';
import type { ColorChoice, PieceColor } from './src/types/chess';
import { SEAT_NAMES, defaultSeatConfig, withController, type Seat, type SeatConfig } from './src/logic/fourPlayer';
import { controllerForBot } from './src/logic/fourPlayerBots';
import type { BughouseTimeControl } from './src/logic/bughouse/rules';
import { bughouseTimeControlOf, presetSeatConfig } from './src/logic/bughouseLayout';
import type { AnalyzeParams } from './src/types/history';
import { variantModeLabel, variantTitle } from './src/logic/fourPlayerVariant';
import { fourVariantOf, type FourMatchFoundPayload, type FourVariant } from './src/logic/fourPlayerWire';
import type { ActiveGameSummary, MatchFoundPayload, SetupChessPairedPayload } from './src/types/multiplayer';
import type { TimeControl } from './src/types/timeControl';

type TimeControlFlowMode =
  | { kind: 'local'; chess960: boolean; kingOfTheHill: boolean; threeCheck: boolean; setupChess: boolean; fogOfWar: boolean; giveaway: boolean; atomic: boolean; duckChess: boolean; spellChess: boolean; horde: boolean; racingKings?: boolean; torpedo?: boolean; knightmate?: boolean; crazyhouse: boolean; capablanca?: CapablancaVariant }
  | { kind: 'bot'; bot: BotPersonality; chess960: boolean; kingOfTheHill: boolean; threeCheck: boolean; setupChess: boolean; fogOfWar: boolean; giveaway: boolean; atomic: boolean; duckChess: boolean; spellChess: boolean; horde: boolean; racingKings?: boolean; torpedo?: boolean; knightmate?: boolean; crazyhouse: boolean; capablanca?: CapablancaVariant }
  | { kind: 'engineVsEngine'; chess960: boolean; kingOfTheHill: boolean; threeCheck: boolean; setupChess: boolean };

type Screen =
  | { name: 'main' }
  | { name: 'playModeSelect' }
  | { name: 'botSelect'; chess960: boolean; kingOfTheHill: boolean; threeCheck: boolean; setupChess: boolean; fogOfWar: boolean; giveaway: boolean; atomic: boolean; duckChess: boolean; spellChess: boolean; horde: boolean; racingKings?: boolean; torpedo?: boolean; knightmate?: boolean; crazyhouse: boolean; capablanca?: CapablancaVariant }
  | { name: 'timeControlSelect'; mode: TimeControlFlowMode }
  | {
      name: 'game';
      timeControl: TimeControl;
      /** Capablanca (10 x 8): 'capablanca' or 'caparandom' (CRC); absent for every 8 x 8 game. Mutually exclusive with every flag below. */
      capablanca?: CapablancaVariant;
      chess960: boolean;
      kingOfTheHill: boolean;
      threeCheck: boolean;
      setupChess: boolean;
      fogOfWar: boolean;
      giveaway: boolean;
      atomic: boolean;
      duckChess: boolean;
      spellChess: boolean;
      horde: boolean;
      racingKings?: boolean;
      torpedo?: boolean;
      knightmate?: boolean;
      crazyhouse: boolean;
      initialFen?: string;
      fromPosition?: boolean;
    }
  | {
      name: 'botGame';
      timeControl: TimeControl;
      bot: BotPersonality;
      chess960: boolean;
      kingOfTheHill: boolean;
      threeCheck: boolean;
      setupChess: boolean;
      fogOfWar: boolean;
      giveaway: boolean;
      atomic: boolean;
      duckChess: boolean;
      spellChess: boolean;
      horde: boolean;
      racingKings?: boolean;
      torpedo?: boolean;
      knightmate?: boolean;
      crazyhouse: boolean;
      /** Capablanca (10 x 8) vs the bot: 'capablanca' or 'caparandom'; absent for every 8 x 8 game. Mutually exclusive with every flag above. */
      capablanca?: CapablancaVariant;
      initialFen?: string;
      fromPosition?: boolean;
      colorChoice: ColorChoice;
    }
  | { name: 'localSetupChessFlow'; timeControl: TimeControl }
  | { name: 'botSetupChessFlow'; timeControl: TimeControl; bot: BotPersonality; colorChoice: ColorChoice }
  | { name: 'analysis'; params: AnalyzeParams }
  // `fromPosition`: opened from the Play menu's "From Position" (or reached again by the back button of the flow below), with "Play from here" shown.
  | { name: 'boardSetup'; fromPosition?: boolean; initialFen?: string }
  // From Position (command #50): the editor's FEN (already validated for play) -> [bot pick] -> the shared time-control picker -> 'game' / 'botGame' with `fromPosition`.
  | { name: 'fromPositionBotSelect'; fen: string }
  | { name: 'fromPositionTimeControl'; fen: string; bot: BotPersonality | null }
  // From Position online (command #53): ONLY a direct challenge (code to a friend) - the editor's FEN + a time control; never Quick Match, never a tournament.
  | { name: 'fromPositionChallenge'; token: string; fen: string }
  | { name: 'pgnImport' }
  // Capablanca C6c (command #84): a 10 x 8 game replayed move by move (from the history list or an imported PGN); never analysed.
  | { name: 'capablancaReplay'; replay: CapablancaReplay; subtitle?: string; backTo: 'main' | 'pgnImport' }
  | { name: 'login' }
  | { name: 'register' }
  | { name: 'onlineTimeControlSelect'; token: string }
  | {
      name: 'matchmaking';
      token: string;
      timeControl: TimeControl;
      variant: GameVariant;
    }
  | { name: 'setupChessOnline'; token: string; pairingId: string; color: PieceColor }
  | { name: 'challenge'; token: string }
  | { name: 'spectateList'; token: string | null }
  | { name: 'bughouseSpectate'; token: string | null; roomId: string }
  | { name: 'spectatorGame'; token: string | null; roomId: string; whiteUsername: string; blackUsername: string }
  | { name: 'onlineGame'; token: string; match: MatchFoundPayload; returnToTournamentId?: string; resume?: boolean }
  | { name: 'tournament'; token: string }
  | { name: 'tournamentStandings'; token: string; tournamentId: string }
  | { name: 'engineSelect' }
  // 4 Player Chess is its own mode, not a variant of the 2-player game (see src/logic/fourPlayer): setup picks who controls each seat.
  // The seat choices travel in the screen state so they survive the trip to the bot picker and on to the time control.
  // 4 Player Giveaway (FOUR_PLAYER_GIVEAWAY_SPEC.md §8) is the same flow with `variant: 'giveaway'`; the Chess entries pass 'ffa'. The variant rides in the
  // screen state exactly like the seat choices, so it survives the trip to the bot picker and on to the time control and the game.
  | { name: 'fourPlayerSetup'; variant: FourVariant; seats: SeatConfig }
  | { name: 'fourPlayerBotSelect'; variant: FourVariant; seats: SeatConfig; seat: Seat }
  | { name: 'fourPlayerTimeControl'; variant: FourVariant; seats: SeatConfig }
  | { name: 'fourPlayerGame'; variant: FourVariant; seats: SeatConfig; timeControl: TimeControl }
  // Online 4 Player (FOUR_PLAYER_ONLINE_SPEC.md §8): Quick Match picks the game and a time control (OnlineTimeControlSelectScreen) -> queue -> the game; spectating is a separate screen.
  // Challenge a Friend (command #35): a friend ROOM for up to four friends, bots fill the empty seats.
  | { name: 'fourPlayerMatchmaking'; variant: FourVariant; token: string; timeControl: TimeControl }
  | { name: 'fourPlayerRoom'; token: string; mode: FourPlayerRoomMode }
  | { name: 'fourPlayerOnlineGame'; token: string; match: FourMatchFoundPayload; timeControl: TimeControl; resume: boolean }
  | { name: 'fourPlayerSpectate'; token: string | null; roomId: string }
  // Bughouse (Local): the seat map of src/logic/bughouse/types.ts on the 4-seat SeatConfig.
  | { name: 'bughouseSetup'; seats: SeatConfig }
  | { name: 'bughouseBotSelect'; seats: SeatConfig; seat: Seat }
  | { name: 'bughouseTimeControl'; seats: SeatConfig }
  | { name: 'bughouseGame'; seats: SeatConfig; timeControl: BughouseTimeControl }
  // Crazy Bughouse Online (W4): Quick Match picks the game and a time control -> queue -> the game (the server's).
  | { name: 'bughouseMatchmaking'; token: string; timeControl: TimeControl }
  // Crazy Bughouse FRIEND ROOMS (W6, moved to Challenge a Friend by command #35): Create Challenge -> a room; Join by Code (or an invite link) -> the room.
  | { name: 'bughouseRoom'; token: string; mode: BughouseRoomMode }
  | { name: 'bughouseOnlineGame'; token: string; match: BugMatchFoundPayload; timeControl: TimeControl; resume: boolean }
  // 3, 5 and 6 Player Chess at one device (commands #89 - #91, #94), a mode of its own with the steps of the 4 Player games: the seats' controllers travel in the screen state, so they survive the trip to
  // the roster and back; how many there are says which game it is.
  | { name: 'multiSeatSetup'; setup: MultiSeatSetup }
  | { name: 'multiSeatBotSelect'; setup: MultiSeatSetup; seat: number }
  | { name: 'multiSeatTimeControl'; setup: MultiSeatSetup }
  | { name: 'multiSeatGame'; setup: MultiSeatSetup; timeControl: TimeControl }
  // Online 3 Player Chess (command #93), as Online 4 Player: Quick Match -> queue -> the game; Challenge a Friend -> a room; spectating.
  // The four `threePlayer*` screens are those of 3, 5 AND 6 Player Chess online (command #97): the variant is in the screen's own data, or in the room it watches
  | { name: 'threePlayerMatchmaking'; variant: MultiVariant; token: string; timeControl: TimeControl }
  | { name: 'threePlayerRoom'; token: string; mode: MultiSeatRoomMode }
  | { name: 'threePlayerOnlineGame'; token: string; match: MultiMatchFoundPayload; timeControl: TimeControl; resume: boolean }
  | { name: 'threePlayerSpectate'; token: string | null; roomId: string }
  | { name: 'themeSelect' }
  | { name: 'streak' }
  | { name: 'puzzleRush'; themeFilter?: string[] }
  | { name: 'puzzleTraining' }
  | { name: 'achievements' }
  | { name: 'diagnosticLogs' }
  | { name: 'openSourceLicenses' }
  | { name: 'pieceGallery' }
  | { name: 'multiSeatPreview' }
  | { name: 'leaderboard'; token: string }
  | { name: 'ratingHistory' }
  | {
      name: 'engineVsEngineSetup';
      timeControl: TimeControl;
      chess960: boolean;
      kingOfTheHill: boolean;
      threeCheck: boolean;
      engine1: BotPersonality | null;
      engine2: BotPersonality | null;
      color1: ColorChoice;
      color2: ColorChoice;
    }
  | {
      name: 'engineVsEngineBotSelect';
      slot: 1 | 2;
      timeControl: TimeControl;
      chess960: boolean;
      kingOfTheHill: boolean;
      threeCheck: boolean;
      engine1: BotPersonality | null;
      engine2: BotPersonality | null;
      color1: ColorChoice;
      color2: ColorChoice;
    }
  | {
      name: 'engineVsEngineGame';
      timeControl: TimeControl;
      chess960: boolean;
      kingOfTheHill: boolean;
      threeCheck: boolean;
      engine1: BotPersonality;
      engine2: BotPersonality;
      color1: ColorChoice;
      color2: ColorChoice;
    };

// DEV ONLY: registers the Bughouse touch-debug overlay (components/devOverlayRegistry.ts). `__DEV__` is the literal false in a release bundle, so this require - and the overlay - are not in it.
if (__DEV__) {
  require('./src/dev/registerTouchDebug');
}

/** The game screen that rejoins a saved online game (a restart, or "Return to your game" from the "already playing" refusal: logic/accountBusy.ts). */
function resumedScreen(game: ActiveOnlineGame, token: string): Screen {
  if (game.kind === 'bughouse') return { name: 'bughouseOnlineGame', token, match: game.match, timeControl: game.timeControl, resume: true };
  if (game.kind === 'threePlayer') return { name: 'threePlayerOnlineGame', token, match: game.match, timeControl: game.timeControl, resume: true };
  return game.kind === 'twoPlayer'
    ? { name: 'onlineGame', token, match: game.match, returnToTournamentId: game.returnToTournamentId, resume: true }
    : { name: 'fourPlayerOnlineGame', token, match: game.match, timeControl: game.timeControl, resume: true };
}

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'main' });
  const [activeTab, setActiveTab] = useState<MainTab>('home');
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  // "Already playing a game on another device" (logic/accountBusy.ts): when THIS device holds the game's rejoin record, the refusal offers to reopen it.
  const findSavedGame = useCallback(async () => {
    const session = authSession;
    if (!session) return null;
    const game = await loadResumableGame(session.user.id);
    return game ? () => setScreen(resumedScreen(game, session.token)) : null;
  }, [authSession]);
  // An online 4 Player game the player left while their seat was still live (a bot plays it after 45 s; they may return until it ends). Kept in
  // memory for the "Return to your game" card; the same game is ALSO persisted (activeGameStorage.ts) so an app restart or a web refresh rejoins it.
  const [fourResume, setFourResume] = useState<{ token: string; match: FourMatchFoundPayload; timeControl: TimeControl } | null>(null);
  // The same for an online Bughouse game (W4b): left while the seat was live -> "Return to your game" on the Bughouse card; also persisted for a restart.
  const [bughouseResume, setBughouseResume] = useState<{ token: string; match: BugMatchFoundPayload; timeControl: TimeControl } | null>(null);
  // The same for online 3, 5 and 6 Player Chess (commands #93, #97; `match.variant` says which); there an empty seat is OUT after 45 s, no bot takes it.
  const [threeResume, setThreeResume] = useState<{ token: string; match: MultiMatchFoundPayload; timeControl: TimeControl } | null>(null);
  // Gates the very first render on the persisted Dark/Light preference having actually loaded —
  // without this, every screen mounts once with useAppColors()'s synchronous default ('light',
  // see colorSchemeSettings.ts) and only corrects itself once restoreColorSchemeMode's AsyncStorage
  // read resolves and notifies subscribers. That's normally a same-frame correction, but showing
  // the wrong theme for even one frame is exactly the reported bug (dark-mode users seeing a
  // flash of light background at cold start) — so nothing renders until it's known for certain.
  const [themeReady, setThemeReady] = useState(false);
  // W6: an invite link (web) opens the app at /bughouse/join/<code>. Once the player is signed in (friend rooms need an account) the Join screen opens with the code already in it; the player
  // still presses Join. The address is put back to "/" so a refresh does not reopen it.
  const [inviteCode, setInviteCode] = useState<string | null>(() => (Platform.OS === 'web' && typeof window !== 'undefined' ? inviteCodeFromPath(window.location.pathname) : null));
  useEffect(() => {
    if (!inviteCode || !authSession) return;
    setInviteCode(null);
    try {
      window.history.replaceState(null, '', '/');
    } catch {
      /* no history API: the link just stays in the address bar */
    }
    setScreen({ name: 'bughouseRoom', token: authSession.token, mode: { kind: 'join', code: inviteCode } });
  }, [inviteCode, authSession]);

  const colors = useAppColors();
  // Nothing renders until the bundled font is settled (loaded, failed or too slow): see logic/typography.ts.
  const fontsSettled = useAppFonts();

  useEffect(() => {
    // Started first (though not awaited before the others below — logDiagnostic is safe to call
    // before this resolves, see its own comment) so this session's own startup log line is never
    // lost regardless of exactly when it fires relative to this.
    restoreDiagnosticLog();
    loadAuthSession().then((session) => {
      // Persisted (see diagnosticLog.ts) so this line survives being read on a LATER launch too —
      // the whole point, since a signed preview/production build has no attached console. The one
      // thing this can't distinguish is "never had a session" from "had one, but the OS-level
      // Keystore key backing it was invalidated", since Android's SecureStore implementation
      // treats both identically (returns null, no exception) by design once a key is gone. If this
      // logs "no session found" right after a real login+close+reopen cycle, that's the
      // Keystore-invalidation case, not an app-level bug.
      logDiagnostic(`[App] Startup session check: ${session ? `restored (user ${session.user.username})` : 'no session found'}`);
      setAuthSession(session);
      // A page reload / app kill in the middle of an online game: walk straight back into the seat (the server holds it for 45 s, and keeps a
      // result that arrived meanwhile for 5 minutes). Only if nothing else has been opened yet, and only for the SAME account that was playing.
      if (session) {
        loadResumableGame(session.user.id).then((game) => {
          if (!game) return;
          logDiagnostic(`[App] Resuming a ${game.kind} online game after a restart (room ${game.match.roomId}).`);
          setScreen((current) => (current.name !== 'main' ? current : resumedScreen(game, session.token)));
        });
      }
    });
    restoreCustomEngines();
    restoreSoundSetting();
    restoreMultiSeatViewSetting();
    restoreCustomThemes();
    restoreActiveThemes();
    restoreColorSchemeMode().finally(() => setThemeReady(true));
    restoreRatings();
    restoreRatingHistory();
    restoreAchievements();
    recordAppOpen();
    // Capablanca C3: after a crash or a reload the Activity keeps the last orientation; every screen but a Capablanca game is portrait.
    void restorePortraitAtLaunch();
  }, []);

  // Immersive edge-to-edge on Android: the system nav bar starts hidden and only reappears as a
  // temporary overlay when the user swipes up from the bottom edge (BEHAVIOR_SHOW_TRANSIENT_BARS_
  // BY_SWIPE, hardcoded into expo-navigation-bar's native setHidden — see its NavigationBarModule.kt),
  // then auto-hides again — the same "gesture-nav" feel as most modern Android apps. iOS has no
  // equivalent concept (its home indicator isn't hideable the same way) and web has no navigation
  // bar at all, so this is Android-only. Re-asserted on every foreground transition because some
  // Android versions/launchers can reset a hidden nav bar back to visible while the app was
  // backgrounded (e.g. after the recents/app-switcher UI was shown over it).
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    NavigationBar.setHidden(true);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') NavigationBar.setHidden(true);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      // Distinct from the startup log above: this fires only when a request was actually made
      // WITH a token and the server rejected it (401) — a real backend-side rejection (token
      // genuinely expired, or the server's JWT_SECRET no longer matches what signed it), not a
      // client-side storage issue. Always paired with the visible alert below, unlike a plain
      // "no session found" at startup.
      logDiagnostic('[App] Session expired: server rejected an authenticated request (401).');
      clearAuthSession();
      setAuthSession(null);
      setScreen({ name: 'login' });
      appAlert('Session Expired', 'Your session has expired. Please log in again.');
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  // The online game on screen is remembered (id + rejoin token + variant, in SecureStore / AsyncStorage - see activeGameStorage.ts) so a reload or
  // app kill can rejoin it. Saved when a game screen opens; refreshed every 20 s while one is open; cleared by the screens when the game ends, on
  // resign / leave and on logout.
  useEffect(() => {
    if (!authSession) return;
    if (screen.name === 'onlineGame') {
      void saveActiveGame({ kind: 'twoPlayer', userId: authSession.user.id, match: screen.match, returnToTournamentId: screen.returnToTournamentId });
    } else if (screen.name === 'fourPlayerOnlineGame') {
      void saveActiveGame({ kind: 'fourPlayer', userId: authSession.user.id, match: screen.match, timeControl: screen.timeControl });
    } else if (screen.name === 'bughouseOnlineGame') {
      void saveActiveGame({ kind: 'bughouse', userId: authSession.user.id, match: screen.match, timeControl: screen.timeControl });
    } else if (screen.name === 'threePlayerOnlineGame') {
      void saveActiveGame({ kind: 'threePlayer', userId: authSession.user.id, match: screen.match, timeControl: screen.timeControl });
    }
  }, [screen, authSession]);
  const liveGameRoomId =
    screen.name === 'onlineGame' || screen.name === 'fourPlayerOnlineGame' || screen.name === 'bughouseOnlineGame' || screen.name === 'threePlayerOnlineGame'
      ? screen.match.roomId
      : (fourResume?.match.roomId ?? bughouseResume?.match.roomId ?? threeResume?.match.roomId ?? null);
  useEffect(() => {
    if (!liveGameRoomId) return;
    const id = setInterval(() => void touchActiveGame(liveGameRoomId), 20_000);
    return () => clearInterval(id);
  }, [liveGameRoomId]);

  const handleLogout = () => {
    void clearActiveGame();
    clearAuthSession();
    setAuthSession(null);
  };

  if (!themeReady || !fontsSettled) {
    return (
      <SafeAreaProvider>
        <View style={{ flex: 1, backgroundColor: colors.background }} />
      </SafeAreaProvider>
    );
  }

  let content;
  if (screen.name === 'main') {
    let tabContent;
    if (activeTab === 'home') {
      tabContent = (
        <HomeScreen
          onPlay={() => setScreen({ name: 'playModeSelect' })}
          onOpenPuzzles={() => setActiveTab('puzzles')}
          onOpenAnalysis={() => setActiveTab('analysis')}
          onOpenStreak={() => setScreen({ name: 'streak' })}
          onAnalyzeGame={(params) => setScreen({ name: 'analysis', params })}
          authToken={authSession?.token ?? null}
        />
      );
    } else if (activeTab === 'puzzles') {
      tabContent = (
        <DailyPuzzleScreen
          authToken={authSession?.token ?? null}
          onOpenPuzzleRush={() => setScreen({ name: 'puzzleRush' })}
          onOpenPuzzleTraining={() => setScreen({ name: 'puzzleTraining' })}
        />
      );
    } else if (activeTab === 'analysis') {
      tabContent = (
        <GameHistoryScreen
          authToken={authSession?.token ?? null}
          onAnalyze={(params) => setScreen({ name: 'analysis', params })}
          onReplayCapablanca={(replay, subtitle) => setScreen({ name: 'capablancaReplay', replay, subtitle, backTo: 'main' })}
          onAuthPress={() => setScreen({ name: 'login' })}
        />
      );
    } else {
      tabContent = (
        <MoreScreen
          authUser={authSession?.user ?? null}
          onAuthPress={() => setScreen({ name: 'login' })}
          onLogout={handleLogout}
          onOpenEngines={() => setScreen({ name: 'engineSelect' })}
          onOpenThemes={() => setScreen({ name: 'themeSelect' })}
          onOpenAchievements={() => setScreen({ name: 'achievements' })}
          onOpenLeaderboard={() => authSession && setScreen({ name: 'leaderboard', token: authSession.token })}
          onOpenRatingHistory={() => setScreen({ name: 'ratingHistory' })}
          onOpenDiagnosticLogs={() => setScreen({ name: 'diagnosticLogs' })}
          onOpenLicenses={() => setScreen({ name: 'openSourceLicenses' })}
        />
      );
    }
    content = (
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>{tabContent}</View>
        <BottomTabBar activeTab={activeTab} onTabPress={setActiveTab} />
      </View>
    );
  } else if (screen.name === 'playModeSelect') {
    content = (
      <PlayModeSelectScreen
        onBack={() => setScreen({ name: 'main' })}
        onOnline={() => authSession && setScreen({ name: 'onlineTimeControlSelect', token: authSession.token })}
        onChallengeFriend={() => authSession && setScreen({ name: 'challenge', token: authSession.token })}
        onTournaments={() => authSession && setScreen({ name: 'tournament', token: authSession.token })}
        onSpectate={() => setScreen({ name: 'spectateList', token: authSession?.token ?? null })}
        onFourPlayerGiveaway={() => setScreen({ name: 'fourPlayerSetup', variant: 'giveaway', seats: defaultSeatConfig() })}
        onChaturaji={() => setScreen({ name: 'fourPlayerSetup', variant: 'chaturaji', seats: defaultSeatConfig() })}
        onBughouse={() => setScreen({ name: 'bughouseSetup', seats: presetSeatConfig('solo') })}
        onMultiSeat={(seats) => setScreen({ name: 'multiSeatSetup', setup: defaultSetup(seats) })}
        fourPlayerResumeVariant={fourResume ? fourVariantOf(fourResume.match) : undefined}
        onFourPlayerResume={
          fourResume && authSession?.token === fourResume.token
            ? () => setScreen({ name: 'fourPlayerOnlineGame', token: fourResume.token, match: fourResume.match, timeControl: fourResume.timeControl, resume: true })
            : undefined
        }
        multiSeatResumeVariant={threeResume?.match.variant}
        onMultiSeatResume={
          threeResume && authSession?.token === threeResume.token
            ? () => setScreen({ name: 'threePlayerOnlineGame', token: threeResume.token, match: threeResume.match, timeControl: threeResume.timeControl, resume: true })
            : undefined
        }
        onBughouseResume={
          bughouseResume && authSession?.token === bughouseResume.token
            ? () => setScreen({ name: 'bughouseOnlineGame', token: bughouseResume.token, match: bughouseResume.match, timeControl: bughouseResume.timeControl, resume: true })
            : undefined
        }
        onBotClassic={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotChess960={() =>
          setScreen({ name: 'botSelect', chess960: true, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotKingOfTheHill={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: true, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotThreeCheck={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: true, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotSetupChess={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: true, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotFogOfWar={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: true, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotGiveaway={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: true, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotAtomic={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: true, duckChess: false, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotDuckChess={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: true, spellChess: false, horde: false, crazyhouse: false })
        }
        onBotSpellChess={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: true, horde: false, crazyhouse: false })
        }
        onBotRacingKings={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, racingKings: true, crazyhouse: false })
        }
        onBotKnightmate={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, knightmate: true, crazyhouse: false })
        }
        onBotCapablanca={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false, capablanca: 'capablanca' })
        }
        onBotCapablancaRandom={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false, capablanca: 'caparandom' })
        }
        onBotTorpedo={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, torpedo: true, crazyhouse: false })
        }
        onBotHorde={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: true, crazyhouse: false })
        }
        onBotCrazyhouse={() =>
          setScreen({ name: 'botSelect', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: true })
        }
        onLocalClassic={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalChess960={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: true, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalKingOfTheHill={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: true, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalThreeCheck={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: true, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalSetupChess={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: true, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalFogOfWar={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: true, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalGiveaway={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: true, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalAtomic={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: true, duckChess: false, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalDuckChess={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: true, spellChess: false, horde: false, crazyhouse: false },
          })
        }
        onLocalSpellChess={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: true, horde: false, crazyhouse: false },
          })
        }
        onLocalHorde={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: true, crazyhouse: false },
          })
        }
        onLocalRacingKings={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, racingKings: true, crazyhouse: false },
          })
        }
        onLocalKnightmate={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, knightmate: true, crazyhouse: false },
          })
        }
        onLocalTorpedo={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, torpedo: true, crazyhouse: false },
          })
        }
        onLocalCrazyhouse={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: true },
          })
        }
        onLocalCapablanca={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false, capablanca: 'capablanca' },
          })
        }
        onLocalCapablancaRandom={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'local', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false, capablanca: 'caparandom' },
          })
        }
        onFourPlayer={() => setScreen({ name: 'fourPlayerSetup', variant: 'ffa', seats: defaultSeatConfig() })}
        onEngineVsEngineClassic={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'engineVsEngine', chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false },
          })
        }
        onEngineVsEngineChess960={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'engineVsEngine', chess960: true, kingOfTheHill: false, threeCheck: false, setupChess: false },
          })
        }
        onEngineVsEngineKingOfTheHill={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'engineVsEngine', chess960: false, kingOfTheHill: true, threeCheck: false, setupChess: false },
          })
        }
        onEngineVsEngineThreeCheck={() =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'engineVsEngine', chess960: false, kingOfTheHill: false, threeCheck: true, setupChess: false },
          })
        }
        onBoardEditor={() => setScreen({ name: 'boardSetup' })}
        onFromPosition={() => setScreen({ name: 'boardSetup', fromPosition: true })}
        onImportPgn={() => setScreen({ name: 'pgnImport' })}
        authUser={authSession?.user ?? null}
        onAuthPress={() => setScreen({ name: 'login' })}
      />
    );
  } else if (screen.name === 'onlineTimeControlSelect') {
    const { token } = screen;
    content = (
      <OnlineTimeControlSelectScreen
        onSelect={(timeControl, game) => {
          // Quick Match (command #35): the 4 Player Variations go to their own queue, the 2-player variants to the 2-player one
          if (isFourSeatGame(game)) {
            const fourVariant = fourVariantOfGame(game);
            setScreen(fourVariant === null ? { name: 'bughouseMatchmaking', token, timeControl } : { name: 'fourPlayerMatchmaking', variant: fourVariant, token, timeControl });
            return;
          }
          if (isMultiSeatGame(game)) {
            setScreen({ name: 'threePlayerMatchmaking', variant: multiVariantOfGame(game), token, timeControl });
            return;
          }
          setScreen({ name: 'matchmaking', token, timeControl, variant: game });
        }}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'matchmaking') {
    const { token } = screen;
    content = (
      <MatchmakingScreen
        authToken={token}
        findSavedGame={findSavedGame}
        timeControl={screen.timeControl}
        variant={screen.variant}
        onMatchFound={(match) => setScreen({ name: 'onlineGame', token, match })}
        onSetupChessPaired={(paired) => setScreen({ name: 'setupChessOnline', token, pairingId: paired.pairingId, color: paired.color })}
        onCancel={() => setScreen({ name: 'main' })}
      />
    );
  } else if (screen.name === 'setupChessOnline') {
    const { token, pairingId, color } = screen;
    content = (
      <SetupChessOnlineScreen
        authToken={token}
        pairingId={pairingId}
        color={color}
        onMatchFound={(match) => setScreen({ name: 'onlineGame', token, match })}
        onCancel={() => setScreen({ name: 'main' })}
      />
    );
  } else if (screen.name === 'onlineGame') {
    const { token, returnToTournamentId } = screen;
    content = (
      <OnlineGameScreen
        authToken={token}
        match={screen.match}
        keepSocketAlive={!!returnToTournamentId}
        tournamentId={returnToTournamentId}
        resume={screen.resume}
        onGameEnded={() => void clearActiveGame()}
        onExit={(reason) => {
          // leaving is a decision: the seat is not kept - unless another tab / device of this account took it (its record now; seatTakeover.ts)
          if (reason !== 'seatTakenOver') void clearActiveGame();
          setScreen(returnToTournamentId ? { name: 'tournamentStandings', token, tournamentId: returnToTournamentId } : { name: 'main' });
        }}
        onAnalyze={(params) => setScreen({ name: 'analysis', params })}
      />
    );
  } else if (screen.name === 'tournament') {
    content = (
      <TournamentScreen
        authToken={screen.token}
        authUser={authSession!.user}
        onEnterStandings={(tournamentId) => setScreen({ name: 'tournamentStandings', token: screen.token, tournamentId })}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'tournamentStandings') {
    const { token, tournamentId } = screen;
    content = (
      <TournamentStandingsScreen
        authToken={token}
        authUser={authSession!.user}
        tournamentId={tournamentId}
        onEnterGame={(match) => setScreen({ name: 'onlineGame', token, match, returnToTournamentId: tournamentId })}
        onExit={() => setScreen({ name: 'main' })}
      />
    );
  } else if (screen.name === 'challenge') {
    const { token } = screen;
    content = (
      <ChallengeScreen
        authToken={token}
        findSavedGame={findSavedGame}
        onMatchFound={(match) => setScreen({ name: 'onlineGame', token, match })}
        onFriendRoom={(target) => {
          // Challenge a Friend (command #35): Crazy Bughouse and the 4-seat games play in friend rooms
          if (target.kind === 'createBughouse') setScreen({ name: 'bughouseRoom', token, mode: { kind: 'create', timeControl: bughouseTimeControlOf(target.timeControl) } });
          else if (target.kind === 'createFour') setScreen({ name: 'fourPlayerRoom', token, mode: { kind: 'create', variant: target.variant, timeControl: { initialSeconds: target.timeControl.initialSeconds, incrementSeconds: target.timeControl.incrementSeconds } } });
          else if (target.kind === 'joinedBughouse') setScreen({ name: 'bughouseRoom', token, mode: { kind: 'joined', room: target.room } });
          else if (target.kind === 'createMulti') setScreen({ name: 'threePlayerRoom', token, mode: { kind: 'create', variant: target.variant, timeControl: { initialSeconds: target.timeControl.initialSeconds, incrementSeconds: target.timeControl.incrementSeconds } } });
          else if (target.kind === 'joinedMulti') setScreen({ name: 'threePlayerRoom', token, mode: { kind: 'joined', room: target.room } });
          else setScreen({ name: 'fourPlayerRoom', token, mode: { kind: 'joined', room: target.room } });
        }}
        onSetupChessPaired={(paired) => setScreen({ name: 'setupChessOnline', token, pairingId: paired.pairingId, color: paired.color })}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'spectateList') {
    const { token } = screen;
    content = (
      <SpectateListScreen
        authToken={token}
        onWatch={(game: ActiveGameSummary) =>
          setScreen({
            name: 'spectatorGame',
            token,
            roomId: game.roomId,
            whiteUsername: game.whiteUsername,
            blackUsername: game.blackUsername,
          })
        }
        onWatchFour={(game) => setScreen({ name: 'fourPlayerSpectate', token, roomId: game.roomId })}
        onWatchBughouse={(game) => setScreen({ name: 'bughouseSpectate', token, roomId: game.roomId })}
        onWatchMultiSeat={(game) => setScreen({ name: 'threePlayerSpectate', token, roomId: game.roomId })}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'bughouseSpectate') {
    content = <BughouseSpectatorScreen key={screen.roomId} authToken={screen.token} roomId={screen.roomId} onExit={() => setScreen({ name: 'spectateList', token: screen.token })} />;
  } else if (screen.name === 'threePlayerSpectate') {
    content = <MultiSeatOnlineGameScreen key={screen.roomId} authToken={screen.token} watch={screen.roomId} onExit={() => setScreen({ name: 'spectateList', token: screen.token })} />;
  } else if (screen.name === 'fourPlayerSpectate') {
    content = <FourPlayerSpectatorScreen authToken={screen.token} roomId={screen.roomId} onExit={() => setScreen({ name: 'spectateList', token: screen.token })} />;
  } else if (screen.name === 'spectatorGame') {
    content = (
      <SpectatorGameScreen
        authToken={screen.token}
        roomId={screen.roomId}
        whiteUsername={screen.whiteUsername}
        blackUsername={screen.blackUsername}
        onExit={() => setScreen({ name: 'spectateList', token: screen.token })}
      />
    );
  } else if (screen.name === 'login') {
    content = (
      <LoginScreen
        onSuccess={(session) => {
          setAuthSession(session);
          setScreen({ name: 'main' });
        }}
        onSwitchToRegister={() => setScreen({ name: 'register' })}
        onBack={() => setScreen({ name: 'main' })}
      />
    );
  } else if (screen.name === 'register') {
    content = (
      <RegisterScreen
        onSuccess={(session) => {
          setAuthSession(session);
          setScreen({ name: 'main' });
        }}
        onSwitchToLogin={() => setScreen({ name: 'login' })}
        onBack={() => setScreen({ name: 'main' })}
      />
    );
  } else if (screen.name === 'botSelect') {
    const { chess960, kingOfTheHill, threeCheck, setupChess, fogOfWar, giveaway, atomic, duckChess, spellChess, horde, racingKings, torpedo, knightmate, crazyhouse, capablanca } = screen;
    content = (
      <BotSelectScreen
        // Capablanca C4: the 10 x 8 bot is our own search (logic/capablancaBot.ts), never a UCI engine: the card names it and "My Engines" is hidden.
        subtitle={capablanca ? capablancaVariantName(capablanca) : undefined}
        engineLabel={capablanca ? 'Capablanca search bot' : undefined}
        chess960={chess960}
        kingOfTheHill={kingOfTheHill}
        threeCheck={threeCheck}
        setupChess={setupChess}
        fogOfWar={fogOfWar}
        giveaway={giveaway}
        atomic={atomic}
        duckChess={duckChess}
        spellChess={spellChess}
        horde={horde}
        racingKings={racingKings}
        torpedo={torpedo}
        knightmate={knightmate}
        crazyhouse={crazyhouse}
        onSelect={(bot) =>
          setScreen({
            name: 'timeControlSelect',
            mode: { kind: 'bot', bot, chess960, kingOfTheHill, threeCheck, setupChess, fogOfWar, giveaway, atomic, duckChess, spellChess, horde, racingKings, torpedo, knightmate, crazyhouse, capablanca },
          })
        }
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'timeControlSelect') {
    const { mode } = screen;
    const variantLabel = mode.chess960
      ? 'Chess960'
      : mode.kingOfTheHill
        ? 'King of the Hill'
        : mode.threeCheck
          ? 'Three-Check'
          : mode.setupChess
            ? 'Setup Chess'
            : mode.kind !== 'engineVsEngine' && mode.fogOfWar
              ? 'Fog of War'
              : mode.kind !== 'engineVsEngine' && mode.giveaway
                ? 'Giveaway'
                : mode.kind !== 'engineVsEngine' && mode.atomic
                  ? 'Atomic'
                  : mode.kind !== 'engineVsEngine' && mode.duckChess
                    ? 'Duck Chess'
                    : mode.kind !== 'engineVsEngine' && mode.spellChess
                      ? 'Spell Chess'
                      : mode.kind !== 'engineVsEngine' && mode.horde
                        ? 'Horde'
                        : mode.kind !== 'engineVsEngine' && mode.racingKings
                          ? 'Racing Kings'
                          : mode.kind !== 'engineVsEngine' && mode.torpedo
                            ? 'Torpedo'
                            : mode.kind !== 'engineVsEngine' && mode.knightmate
                              ? 'Knightmate'
                              : mode.kind !== 'engineVsEngine' && mode.crazyhouse
                                ? 'Crazyhouse'
                                : mode.kind !== 'engineVsEngine' && mode.capablanca
                                  ? capablancaVariantName(mode.capablanca)
                                  : undefined;
    const subtitle =
      mode.kind === 'bot'
        ? variantLabel
          ? `${mode.bot.name} · ${variantLabel}`
          : mode.bot.name
        : mode.kind === 'engineVsEngine'
          ? variantLabel
            ? `Engine vs Engine · ${variantLabel}`
            : 'Engine vs Engine'
          : variantLabel;
    content = (
      <TimeControlSelectScreen
        subtitle={subtitle}
        showColorPicker={mode.kind === 'bot'}
        onSelect={(timeControl, colorChoice) => {
          // Setup Chess needs the army-builder flow before a game screen can start at all — see
          // LocalSetupChessFlowScreen/BotSetupChessFlowScreen, both of which end by producing an
          // initialFen and handing off to the same 'game'/'botGame' screens every other variant
          // already uses.
          if (mode.setupChess && mode.kind === 'local') {
            setScreen({ name: 'localSetupChessFlow', timeControl });
            return;
          }
          if (mode.setupChess && mode.kind === 'bot') {
            setScreen({ name: 'botSetupChessFlow', timeControl, bot: mode.bot, colorChoice: colorChoice ?? 'random' });
            return;
          }
          setScreen(
            mode.kind === 'local'
              ? {
                  name: 'game',
                  timeControl,
                  chess960: mode.chess960,
                  kingOfTheHill: mode.kingOfTheHill,
                  threeCheck: mode.threeCheck,
                  setupChess: false,
                  fogOfWar: mode.fogOfWar,
                  giveaway: mode.giveaway,
                  atomic: mode.atomic,
                  duckChess: mode.duckChess,
                  spellChess: mode.spellChess,
                  horde: mode.horde,
                  racingKings: mode.racingKings,
                  torpedo: mode.torpedo,
                  knightmate: mode.knightmate,
                  crazyhouse: mode.crazyhouse,
                  capablanca: mode.capablanca,
                }
              : mode.kind === 'bot'
                ? {
                    name: 'botGame',
                    timeControl,
                    bot: mode.bot,
                    chess960: mode.chess960,
                    kingOfTheHill: mode.kingOfTheHill,
                    threeCheck: mode.threeCheck,
                    setupChess: false,
                    fogOfWar: mode.fogOfWar,
                    giveaway: mode.giveaway,
                  atomic: mode.atomic,
                  duckChess: mode.duckChess,
                  spellChess: mode.spellChess,
                  horde: mode.horde,
                  racingKings: mode.racingKings,
                  torpedo: mode.torpedo,
                  knightmate: mode.knightmate,
                  crazyhouse: mode.crazyhouse,
                    capablanca: mode.capablanca,
                    colorChoice: colorChoice ?? 'random',
                  }
                : {
                    name: 'engineVsEngineSetup',
                    timeControl,
                    chess960: mode.chess960,
                    kingOfTheHill: mode.kingOfTheHill,
                    threeCheck: mode.threeCheck,
                    engine1: null,
                    engine2: null,
                    color1: 'random',
                    color2: 'random',
                  }
          );
        }}
        onBack={() =>
          setScreen(
            mode.kind === 'bot'
              ? {
                  name: 'botSelect',
                  chess960: mode.chess960,
                  kingOfTheHill: mode.kingOfTheHill,
                  threeCheck: mode.threeCheck,
                  setupChess: mode.setupChess,
                  fogOfWar: mode.fogOfWar,
                  giveaway: mode.giveaway,
                  atomic: mode.atomic,
                  duckChess: mode.duckChess,
                  spellChess: mode.spellChess,
                  horde: mode.horde,
                  racingKings: mode.racingKings,
                  torpedo: mode.torpedo,
                  knightmate: mode.knightmate,
                  crazyhouse: mode.crazyhouse,
                  capablanca: mode.capablanca,
                }
              : { name: 'playModeSelect' }
          )
        }
      />
    );
  } else if (screen.name === 'analysis') {
    content = <AnalysisScreen {...screen.params} onExit={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'boardSetup') {
    content = (
      <BoardSetupScreen
        fromPosition={screen.fromPosition}
        initialFen={screen.initialFen}
        onBack={() => setScreen({ name: 'playModeSelect' })}
        onAnalyze={(params) => setScreen({ name: 'analysis', params })}
        onlineAvailable={authSession !== null}
        onPlay={(fen, mode) =>
          setScreen(
            mode === 'friend' && authSession
              ? { name: 'fromPositionChallenge', token: authSession.token, fen }
              : mode === 'bot'
                ? { name: 'fromPositionBotSelect', fen }
                : { name: 'fromPositionTimeControl', fen, bot: null }
          )
        }
      />
    );
  } else if (screen.name === 'fromPositionChallenge') {
    const { token, fen } = screen;
    content = (
      <ChallengeScreen
        authToken={token}
        fromPositionFen={fen}
        onMatchFound={(match) => setScreen({ name: 'onlineGame', token, match })}
        // never reached from a From Position challenge (no game chips: the friend-room targets are four-seat / Bughouse only), kept for the shared prop contract
        onFriendRoom={() => setScreen({ name: 'boardSetup', fromPosition: true, initialFen: fen })}
        onSetupChessPaired={() => setScreen({ name: 'boardSetup', fromPosition: true, initialFen: fen })}
        onBack={() => setScreen({ name: 'boardSetup', fromPosition: true, initialFen: fen })}
      />
    );
  } else if (screen.name === 'fromPositionBotSelect') {
    const { fen } = screen;
    content = (
      <BotSelectScreen
        subtitle="From Position"
        onSelect={(bot) => setScreen({ name: 'fromPositionTimeControl', fen, bot })}
        onBack={() => setScreen({ name: 'boardSetup', fromPosition: true, initialFen: fen })}
      />
    );
  } else if (screen.name === 'fromPositionTimeControl') {
    const { fen, bot } = screen;
    content = (
      <TimeControlSelectScreen
        subtitle={bot ? `${bot.name} · From Position` : 'From Position'}
        showColorPicker={bot !== null}
        onSelect={(timeControl, colorChoice) =>
          setScreen(
            bot
              ? {
                  name: 'botGame',
                  timeControl,
                  bot,
                  chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false,
                  atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false,
                  initialFen: fen,
                  fromPosition: true,
                  colorChoice: colorChoice ?? 'random',
                }
              : {
                  name: 'game',
                  timeControl,
                  chess960: false, kingOfTheHill: false, threeCheck: false, setupChess: false, fogOfWar: false, giveaway: false,
                  atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false,
                  initialFen: fen,
                  fromPosition: true,
                }
          )
        }
        onBack={() => setScreen(bot ? { name: 'fromPositionBotSelect', fen } : { name: 'boardSetup', fromPosition: true, initialFen: fen })}
      />
    );
  } else if (screen.name === 'pgnImport') {
    content = (
      <PgnImportScreen
        onBack={() => setScreen({ name: 'playModeSelect' })}
        onAnalyze={(params) => setScreen({ name: 'analysis', params })}
        onReplayCapablanca={(replay) => setScreen({ name: 'capablancaReplay', replay, backTo: 'pgnImport' })}
      />
    );
  } else if (screen.name === 'capablancaReplay') {
    const { backTo } = screen;
    content = <CapablancaReplayScreen replay={screen.replay} subtitle={screen.subtitle} onExit={() => setScreen(backTo === 'pgnImport' ? { name: 'pgnImport' } : { name: 'main' })} />;
  } else if (screen.name === 'fourPlayerSetup') {
    const { variant, seats } = screen;
    content = (
      <FourPlayerSetupScreen
        variant={variant}
        seats={seats}
        onChange={(next) => setScreen({ name: 'fourPlayerSetup', variant, seats: next })}
        onPickBot={(seat) => setScreen({ name: 'fourPlayerBotSelect', variant, seats, seat })}
        onContinue={() => setScreen({ name: 'fourPlayerTimeControl', variant, seats })}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'fourPlayerBotSelect') {
    const { variant, seats, seat } = screen;
    content = (
      <BotSelectScreen
        subtitle={`${variantTitle(variant)} · ${SEAT_NAMES[seat]}`}
        engineLabel={`${variantTitle(variant)} bot`}
        onSelect={(bot) => setScreen({ name: 'fourPlayerSetup', variant, seats: withController(seats, seat, controllerForBot(bot)) })}
        onBack={() => setScreen({ name: 'fourPlayerSetup', variant, seats })}
      />
    );
  } else if (screen.name === 'fourPlayerTimeControl') {
    const { variant, seats } = screen;
    content = (
      <TimeControlSelectScreen
        subtitle={`${variantTitle(variant)} · ${variantModeLabel(variant)}`}
        onSelect={(timeControl) => setScreen({ name: 'fourPlayerGame', variant, seats, timeControl })}
        onBack={() => setScreen({ name: 'fourPlayerSetup', variant, seats })}
      />
    );
  } else if (screen.name === 'fourPlayerGame') {
    content = <FourPlayerGameScreen variant={screen.variant} seats={screen.seats} timeControl={screen.timeControl} onExit={() => setScreen({ name: 'playModeSelect' })} />;
  } else if (screen.name === 'multiSeatSetup') {
    const { setup } = screen;
    content = (
      <MultiSeatSetupScreen
        setup={setup}
        onChange={(next) => setScreen({ name: 'multiSeatSetup', setup: next })}
        onPickBot={(seat) => setScreen({ name: 'multiSeatBotSelect', setup, seat })}
        onContinue={() => setScreen({ name: 'multiSeatTimeControl', setup })}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'multiSeatBotSelect') {
    const { setup, seat } = screen;
    const title = multiSeatTitle(setup.length as SeatCount);
    content = (
      <BotSelectScreen
        subtitle={`${title} · ${MULTI_SEAT_NAMES[seat]}`}
        engineLabel={`${title} bot`}
        onSelect={(bot) => setScreen({ name: 'multiSeatSetup', setup: withSeat(setup, seat, controllerForBot(bot)) })}
        onBack={() => setScreen({ name: 'multiSeatSetup', setup })}
      />
    );
  } else if (screen.name === 'multiSeatTimeControl') {
    const { setup } = screen;
    content = (
      <TimeControlSelectScreen
        subtitle={`${multiSeatTitle(setup.length as SeatCount)} · ${MULTI_SEAT_SUBTITLE}`}
        onSelect={(timeControl) => setScreen({ name: 'multiSeatGame', setup, timeControl })}
        onBack={() => setScreen({ name: 'multiSeatSetup', setup })}
      />
    );
  } else if (screen.name === 'multiSeatGame') {
    content = <MultiSeatGameScreen setup={screen.setup} timeControl={screen.timeControl} onExit={() => setScreen({ name: 'playModeSelect' })} />;
  } else if (screen.name === 'bughouseSetup') {
    const { seats } = screen;
    content = (
      <BughouseSetupScreen
        seats={seats}
        onChange={(next) => setScreen({ name: 'bughouseSetup', seats: next })}
        onPickBot={(seat) => setScreen({ name: 'bughouseBotSelect', seats, seat })}
        onContinue={() => setScreen({ name: 'bughouseTimeControl', seats })}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'bughouseBotSelect') {
    const { seats, seat } = screen;
    content = (
      <BotSelectScreen
        subtitle={`Crazy Bughouse · seat ${seat + 1}`}
        engineLabel="Crazy Bughouse bot"
        onSelect={(bot) => setScreen({ name: 'bughouseSetup', seats: withController(seats, seat, controllerForBot(bot)) })}
        onBack={() => setScreen({ name: 'bughouseSetup', seats })}
      />
    );
  } else if (screen.name === 'bughouseTimeControl') {
    const { seats } = screen;
    content = (
      <TimeControlSelectScreen
        subtitle="Crazy Bughouse · Local"
        onSelect={(timeControl) => setScreen({ name: 'bughouseGame', seats, timeControl: bughouseTimeControlOf(timeControl) })}
        onBack={() => setScreen({ name: 'bughouseSetup', seats })}
      />
    );
  } else if (screen.name === 'bughouseGame') {
    content = <BughouseGameScreen seats={screen.seats} timeControl={screen.timeControl} onExit={() => setScreen({ name: 'playModeSelect' })} />;
  } else if (screen.name === 'bughouseRoom') {
    const { token, mode } = screen;
    content = (
      <BughouseRoomScreen
        authToken={token}
        findSavedGame={findSavedGame}
        mode={mode}
        onMatchFound={(match, label) => {
          setBughouseResume(null);
          setScreen({ name: 'bughouseOnlineGame', token, match, timeControl: timeControlOfMatch(match.timeControl, label || match.timeControlLabel), resume: false });
        }}
        onExit={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'bughouseMatchmaking') {
    const { token, timeControl } = screen;
    content = (
      <BughouseMatchmakingScreen
        authToken={token}
        findSavedGame={findSavedGame}
        timeControl={bughouseTimeControlOf(timeControl)}
        timeControlLabel={timeControl.label}
        onMatchFound={(match) => {
          setBughouseResume(null);
          setScreen({ name: 'bughouseOnlineGame', token, match, timeControl, resume: false });
        }}
        onCancel={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'bughouseOnlineGame') {
    const { token, match, timeControl, resume } = screen;
    content = (
      <BughouseOnlineGameScreen
        key={match.roomId}
        authToken={token}
        match={match}
        resume={resume}
        onGameEnded={() => void clearActiveGame()}
        onExit={(resumable, reason) => {
          if (!resumable && reason !== 'seatTakenOver') void clearActiveGame(); // a taken-over seat's record belongs to the other tab now
          setBughouseResume(resumable ? { token, match, timeControl } : null);
          setScreen({ name: 'playModeSelect' });
        }}
        onPlayAgain={() => {
          void clearActiveGame();
          setBughouseResume(null);
          setScreen({ name: 'bughouseMatchmaking', token, timeControl }); // the same time control again
        }}
      />
    );
  } else if (screen.name === 'threePlayerRoom') {
    const { token, mode } = screen;
    content = (
      <FourPlayerRoomScreen
        authToken={token}
        findSavedGame={findSavedGame}
        mode={mode}
        onMatchFound={(match: MultiMatchFoundPayload) => {
          const { initialSeconds, incrementSeconds } = match.timeControl;
          setThreeResume(null);
          setScreen({ name: 'threePlayerOnlineGame', token, match, timeControl: presetOrCustom(initialSeconds, incrementSeconds, match.timeControlLabel, `multi-room-${initialSeconds}-${incrementSeconds}`), resume: false });
        }}
        onExit={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'threePlayerMatchmaking') {
    const { token, timeControl, variant } = screen;
    content = (
      <MultiSeatMatchmakingScreen
        variant={variant}
        authToken={token}
        findSavedGame={findSavedGame}
        timeControl={timeControl}
        onMatchFound={(match) => {
          setThreeResume(null);
          setScreen({ name: 'threePlayerOnlineGame', token, match, timeControl, resume: false });
        }}
        onCancel={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'threePlayerOnlineGame') {
    const { token, match, timeControl, resume } = screen;
    content = (
      <MultiSeatOnlineGameScreen
        key={match.roomId}
        authToken={token}
        match={match}
        resume={resume}
        onGameEnded={() => void clearActiveGame()}
        onExit={(resumable, reason) => {
          if (!resumable && reason !== 'seatTakenOver') void clearActiveGame(); // a taken-over seat's record belongs to the other tab now
          setThreeResume(resumable ? { token, match, timeControl } : null);
          setScreen({ name: 'playModeSelect' });
        }}
        onPlayAgain={() => {
          void clearActiveGame();
          setThreeResume(null);
          setScreen({ name: 'threePlayerMatchmaking', variant: match.variant, token, timeControl }); // the same game again
        }}
      />
    );
  } else if (screen.name === 'fourPlayerRoom') {
    const { token, mode } = screen;
    content = (
      <FourPlayerRoomScreen
        authToken={token}
        findSavedGame={findSavedGame}
        mode={mode}
        onMatchFound={(match: FourMatchFoundPayload) => {
          setFourResume(null);
          setScreen({
            name: 'fourPlayerOnlineGame',
            token,
            match,
            timeControl: presetOrCustom(match.timeControl.initialSeconds, match.timeControl.incrementSeconds, match.timeControlLabel ?? '', `four-room-${match.timeControl.initialSeconds}-${match.timeControl.incrementSeconds}`),
            resume: false,
          });
        }}
        onExit={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'fourPlayerMatchmaking') {
    const { variant, token, timeControl } = screen;
    content = (
      <FourPlayerMatchmakingScreen
        variant={variant}
        authToken={token}
        findSavedGame={findSavedGame}
        timeControl={timeControl}
        onMatchFound={(match) => {
          setFourResume(null);
          setScreen({ name: 'fourPlayerOnlineGame', token, match, timeControl, resume: false });
        }}
        onCancel={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'fourPlayerOnlineGame') {
    const { token, match, timeControl, resume } = screen;
    content = (
      <FourPlayerOnlineGameScreen
        key={match.roomId}
        authToken={token}
        match={match}
        resume={resume}
        onGameEnded={() => void clearActiveGame()}
        onExit={(resumable, reason) => {
          if (!resumable && reason !== 'seatTakenOver') void clearActiveGame(); // a taken-over seat's record belongs to the other tab now
          setFourResume(resumable ? { token, match, timeControl } : null);
          setScreen({ name: 'playModeSelect' });
        }}
        onPlayAgain={() => {
          void clearActiveGame();
          setFourResume(null);
          setScreen({ name: 'fourPlayerMatchmaking', variant: fourVariantOf(match), token, timeControl }); // the same game again
        }}
      />
    );
  } else if (screen.name === 'engineSelect') {
    content = <EngineSelectScreen onBack={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'themeSelect') {
    content = <ThemeSelectScreen onBack={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'streak') {
    content = <StreakScreen onBack={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'puzzleRush') {
    content = <PuzzleRushScreen onExit={() => setScreen({ name: 'main' })} themeFilter={screen.themeFilter} />;
  } else if (screen.name === 'puzzleTraining') {
    content = (
      <PuzzleTrainingScreen
        onBack={() => setScreen({ name: 'main' })}
        onStart={(themes) => setScreen({ name: 'puzzleRush', themeFilter: themes })}
      />
    );
  } else if (screen.name === 'achievements') {
    content = <AchievementsScreen onBack={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'leaderboard') {
    content = <LeaderboardScreen authToken={screen.token} onBack={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'ratingHistory') {
    content = <RatingHistoryScreen onBack={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'diagnosticLogs') {
    content = (
      <DiagnosticLogsScreen
        onBack={() => setScreen({ name: 'main' })}
        onOpenPieceGallery={() => setScreen({ name: 'pieceGallery' })}
        onOpenMultiSeatPreview={() => setScreen({ name: 'multiSeatPreview' })}
      />
    );
  } else if (screen.name === 'openSourceLicenses') {
    content = <OpenSourceLicensesScreen onBack={() => setScreen({ name: 'main' })} />;
  } else if (screen.name === 'pieceGallery') {
    content = <PieceGalleryScreen onBack={() => setScreen({ name: 'diagnosticLogs' })} />;
  } else if (screen.name === 'multiSeatPreview') {
    content = <MultiSeatPreviewScreen onBack={() => setScreen({ name: 'diagnosticLogs' })} />;
  } else if (screen.name === 'engineVsEngineSetup') {
    content = (
      <EngineVsEngineSetupScreen
        engine1={screen.engine1}
        engine2={screen.engine2}
        color1={screen.color1}
        color2={screen.color2}
        onPickEngine1={() => setScreen({ ...screen, name: 'engineVsEngineBotSelect', slot: 1 })}
        onPickEngine2={() => setScreen({ ...screen, name: 'engineVsEngineBotSelect', slot: 2 })}
        onChangeColor1={(color1) => setScreen({ ...screen, color1 })}
        onChangeColor2={(color2) => setScreen({ ...screen, color2 })}
        onStart={() => {
          if (!screen.engine1 || !screen.engine2) return;
          setScreen({
            name: 'engineVsEngineGame',
            timeControl: screen.timeControl,
            chess960: screen.chess960,
            kingOfTheHill: screen.kingOfTheHill,
            threeCheck: screen.threeCheck,
            engine1: screen.engine1,
            engine2: screen.engine2,
            color1: screen.color1,
            color2: screen.color2,
          });
        }}
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'engineVsEngineBotSelect') {
    content = (
      <BotSelectScreen
        chess960={screen.chess960}
        kingOfTheHill={screen.kingOfTheHill}
        threeCheck={screen.threeCheck}
        onBack={() => setScreen({ ...screen, name: 'engineVsEngineSetup' })}
        onSelect={(bot) =>
          setScreen({
            ...screen,
            name: 'engineVsEngineSetup',
            engine1: screen.slot === 1 ? bot : screen.engine1,
            engine2: screen.slot === 2 ? bot : screen.engine2,
          })
        }
      />
    );
  } else if (screen.name === 'engineVsEngineGame') {
    content = (
      <EngineVsEngineGameScreen
        timeControl={screen.timeControl}
        chess960={screen.chess960}
        kingOfTheHill={screen.kingOfTheHill}
        threeCheck={screen.threeCheck}
        engine1={screen.engine1}
        engine2={screen.engine2}
        colorChoice1={screen.color1}
        colorChoice2={screen.color2}
        onExit={() => setScreen({ name: 'main' })}
        onAnalyze={(params) => setScreen({ name: 'analysis', params })}
      />
    );
  } else if (screen.name === 'botGame') {
    content = (
      <BotGameScreen
        bot={screen.bot}
        timeControl={screen.timeControl}
        chess960={screen.chess960}
        kingOfTheHill={screen.kingOfTheHill}
        threeCheck={screen.threeCheck}
        setupChess={screen.setupChess}
        fogOfWar={screen.fogOfWar}
        giveaway={screen.giveaway}
        atomic={screen.atomic}
        duckChess={screen.duckChess}
        spellChess={screen.spellChess}
        horde={screen.horde}
        racingKings={screen.racingKings}
        torpedo={screen.torpedo}
        knightmate={screen.knightmate}
        crazyhouse={screen.crazyhouse}
        capablanca={screen.capablanca}
        initialFen={screen.initialFen}
        fromPosition={screen.fromPosition}
        colorChoice={screen.colorChoice}
        authToken={authSession?.token ?? null}
        onExit={() => setScreen({ name: 'main' })}
        onAnalyze={(params) => setScreen({ name: 'analysis', params })}
      />
    );
  } else if (screen.name === 'localSetupChessFlow') {
    const { timeControl } = screen;
    content = (
      <LocalSetupChessFlowScreen
        onDone={(initialFen) =>
          setScreen({
            name: 'game',
            timeControl,
            chess960: false,
            kingOfTheHill: false,
            threeCheck: false,
            setupChess: true,
            fogOfWar: false,
            giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false,
            initialFen,
          })
        }
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else if (screen.name === 'botSetupChessFlow') {
    const { timeControl, bot, colorChoice } = screen;
    content = (
      <BotSetupChessFlowScreen
        botName={bot.name}
        colorChoice={colorChoice}
        onDone={(initialFen, color) =>
          setScreen({
            name: 'botGame',
            timeControl,
            bot,
            chess960: false,
            kingOfTheHill: false,
            threeCheck: false,
            setupChess: true,
            fogOfWar: false,
            giveaway: false, atomic: false, duckChess: false, spellChess: false, horde: false, crazyhouse: false,
            initialFen,
            colorChoice: color,
          })
        }
        onBack={() => setScreen({ name: 'playModeSelect' })}
      />
    );
  } else {
    content = (
      <LocalGameScreen
        timeControl={screen.timeControl}
        chess960={screen.chess960}
        kingOfTheHill={screen.kingOfTheHill}
        threeCheck={screen.threeCheck}
        setupChess={screen.setupChess}
        fogOfWar={screen.fogOfWar}
        giveaway={screen.giveaway}
        atomic={screen.atomic}
        duckChess={screen.duckChess}
        spellChess={screen.spellChess}
        horde={screen.horde}
        racingKings={screen.racingKings}
        torpedo={screen.torpedo}
        knightmate={screen.knightmate}
        crazyhouse={screen.crazyhouse}
        capablanca={screen.capablanca}
        initialFen={screen.initialFen}
        fromPosition={screen.fromPosition}
        authToken={authSession?.token ?? null}
        onExit={() => setScreen({ name: 'main' })}
        onAnalyze={(params) => setScreen({ name: 'analysis', params })}
      />
    );
  }

  return (
    <SafeAreaProvider>
      <SideInsetsFrame
        bottom={screen.name !== 'main'}
        style={{ flex: 1, backgroundColor: colors.background }}
        // Observes every touch start without claiming it (returns false), so Resign/Hint/Undo, scroll
        // views etc. behave exactly as before — see src/logic/screenTouches.ts.
        onStartShouldSetResponderCapture={(e) => {
          notifyScreenTouch(e.nativeEvent.pageX, e.nativeEvent.pageY);
          return false;
        }}
      >
        {content}
      </SideInsetsFrame>
      <AppAlertHost />
      <StatusBar style={colors.mode === 'dark' ? 'light' : 'dark'} />
    </SafeAreaProvider>
  );
}
