/**
 * The screens of the Android device matrix and how to reach each one from a fresh load of the app (no backend, no account: a guest on a Local game).
 *
 * A step is one of: { text, nth? } (click the nth element whose whole text is `text`), { label } (click the element with that aria-label), { id } (click the data-testid),
 * { wait } (ms), { fill: [placeholder, value] }. `boardKind` names the board's minimum cell (android-matrix-def.mjs CRITERIA.minBoardCell).
 * `reach: { text, fixed? }` names a control that must be pressable with its whole box: after a scroll of its own scroll view, or (`fixed`) without one (command #97c).
 * A screen whose steps fail is a FAILED screen of the matrix, never a silent skip. `server` names the scripted server of an online screen (android-matrix-fake-server.mjs).
 *
 * Screens that exist only on another branch (Bughouse is on paired/bughouse) are added there, in android-matrix-screens-extra.mjs (an optional file the runner loads, exporting EXTRA_SCREENS), and merged with `allScreens`.
 */
const PLAY = { text: 'Play' };

export const SCREENS = [
  { id: 'home', title: 'Home (with the tab bar)', steps: [], glyphs: 4 },
  { id: 'streak', title: 'Streak', steps: [{ text: '🔥' }] },
  { id: 'play-menu', title: 'Play menu (full scroll)', steps: [PLAY] },
  { id: 'time-control', title: 'Time control (2-player)', steps: [PLAY, { text: 'Classic', nth: 1 }] },
  { id: 'game-2p', title: 'Game: 2-player (Local classic)', steps: [PLAY, { text: 'Classic', nth: 1 }, { text: '5 min' }], boardKind: 'twoPlayer', pieces: { mode: 'bw', allKinds: true } },
  // The move list above the board (command #32): three moves are played by clicking the board (`board` steps), then the strip's numbers and moves must share one line (the `movelist` check).
  // Web only: the phone's run reads the strip from its accessibility tree in the 2-player touch check instead (scripts/android/e2e.mjs).
  { id: 'game-2p-moves', title: 'Game: 2-player with a move list (number and move on one line)', steps: [PLAY, { text: 'Classic', nth: 1 }, { text: '5 min' }, { board: 'e2' }, { board: 'e4' }, { board: 'e7' }, { board: 'e5' }, { board: 'g1' }, { board: 'f3' }], boardKind: 'twoPlayer', moveList: true, webOnly: true },
  // Command #64: the Crazyhouse pocket chips (ReserveTray, 32 dp rows) and the Spell Chess Freeze/Jump row (32 dp) must not overflow, wrap or cover the board. Crazyhouse: e4 d5 exd5 puts a pawn in
  // White's pocket, so a chip exists to be judged. (Spell Chess shows its row from the first move, no capture is needed.)
  { id: 'game-crazyhouse-pocket', title: 'Game: Crazyhouse with a pocket chip', steps: [PLAY, { text: 'Crazyhouse', nth: 1 }, { text: '5 min' }, { board: 'e2' }, { board: 'e4' }, { board: 'd7' }, { board: 'd5' }, { board: 'e4' }, { board: 'd5' }], boardKind: 'twoPlayer', webOnly: true },
  { id: 'game-spell-bar', title: 'Game: Spell Chess with the Freeze/Jump row', steps: [PLAY, { text: 'Spell\nChess', nth: 1 }, { text: '5 min' }], boardKind: 'twoPlayer', webOnly: true },
  { id: 'game-2p-options', title: 'Game: 2-player, Options menu', steps: [PLAY, { text: 'Classic', nth: 1 }, { text: '5 min' }, { text: 'Options' }] },
  { id: 'bot-select', title: 'Setup: 2-player vs a bot', steps: [PLAY, { text: 'Classic', nth: 0 }] },
  { id: 'setup-chess', title: 'Setup: Setup Chess (Local)', steps: [PLAY, { text: 'Setup Chess', nth: 1 }] },
  // the Board Editor (From Position, command #55b): the 64 squares and the toolbar at every size (it wrapped to 7 columns at 360 dp)
  { id: 'board-editor', title: 'Board Editor (From Position)', steps: [PLAY, { text: 'From Position' }] },
  { id: 'engine-vs-engine', title: 'Setup: Engine vs Engine', steps: [PLAY, { text: 'Classic', nth: 2 }] },
  { id: 'ffa-setup', title: 'Setup: 4 Player Chess', steps: [PLAY, { label: '4 Player Chess' }] },
  { id: 'ffa-time', title: 'Time control: 4 Player', steps: [PLAY, { label: '4 Player Chess' }, { text: 'Choose time control' }] },
  // Capablanca C3 (command #78): the 10 x 8 game is played in LANDSCAPE (the app locks the window; a browser cannot be turned, so the screen is judged only at the matrix's landscape
  // windows: `orientation`), with its own minimum square (`capablancaLandscape`) instead of the 8 x 8 one. Web only: the phone run's tree check is portrait.
  // C4 (command #79): the Bots card (above Local) has a "Capablanca" row too: nth 0 = Bots, nth 1 = Local.
  { id: 'game-capablanca-landscape', title: 'Game: Capablanca 10 x 8 (landscape)', steps: [PLAY, { text: 'Capablanca', nth: 1 }, { text: '5 min' }], boardKind: 'capablancaLandscape', orientation: 'landscape', webOnly: true },
  { id: 'game-capablanca-bot-landscape', title: 'Game: Capablanca 10 x 8 vs the bot (landscape)', steps: [PLAY, { text: 'Capablanca', nth: 0 }, { text: 'Kiddo' }, { text: 'White' }, { text: '5 min' }], boardKind: 'capablancaLandscape', orientation: 'landscape', webOnly: true },
  { id: 'game-ffa', title: 'Game: 4 Player Chess', steps: [PLAY, { label: '4 Player Chess' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'fourPlayer', pieces: { mode: 'seat' } },
  { id: 'giveaway-setup', title: 'Setup: 4 Player Giveaway', steps: [PLAY, { label: '4 Player Giveaway' }] },
  { id: 'game-giveaway', title: 'Game: 4 Player Giveaway', steps: [PLAY, { label: '4 Player Giveaway' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'fourPlayer', pieces: { mode: 'seat' } },
  { id: 'chaturaji-setup', title: 'Setup: Chaturaji', steps: [PLAY, { label: 'Chaturaji' }] },
  { id: 'game-chaturaji', title: 'Game: Chaturaji', steps: [PLAY, { label: 'Chaturaji' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'chaturaji', pieces: { mode: 'seat' } },
  { id: 'rules-chaturaji', title: 'Rules sheet: Chaturaji', steps: [PLAY, { label: 'Chaturaji' }, { id: 'how-to-play' }] },
  // Commands #89 - #91: 3 Player Chess with the steps of the 4 Player games: the setup (you and two bots), the game against bots, and the game of three people (the bots' seats set to Human).
  // Web only: the phone's end-to-end scenario is threePlayerBots (scripts/android/e2e.mjs), the game of three people is a manual check there (MULTISEAT_SPEC.md section 14).
  { id: 'setup-three-player', title: 'Setup: 3 Player Chess', steps: [PLAY, { label: '3 Player Chess' }], webOnly: true },
  { id: 'rules-three-player', title: 'Rules sheet: 3 Player Chess', steps: [PLAY, { label: '3 Player Chess' }, { id: 'how-to-play' }], orientation: 'portrait', webOnly: true },
  { id: 'game-three-player-bots', title: 'Game: 3 Player Chess vs bots (portrait)', steps: [PLAY, { label: '3 Player Chess' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'multiSeat', orientation: 'portrait', webOnly: true },
  { id: 'game-three-player', title: 'Game: 3 Player Chess, three people (portrait)', steps: [PLAY, { label: '3 Player Chess' }, { label: 'Blue: human' }, { label: 'Yellow: human' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'multiSeat', orientation: 'portrait', webOnly: true },
  // Commands #94, #96: 5 and 6 Player Chess: the setup, and the game in landscape (the lock does nothing in a browser, so the landscape windows are judged), against bots as it opens, zoomed in twice,
  // against the bots with the longest names (the seat cards are narrow), and of five people. Web only: the phone's scenarios are `multiPlayerLandscape` and `multiPlayerBots` (scripts/android/e2e.mjs).
  { id: 'setup-five-player', title: 'Setup: 5 Player Chess', steps: [PLAY, { label: '5 Player Chess' }], webOnly: true },
  { id: 'setup-six-player', title: 'Setup: 6 Player Chess', steps: [PLAY, { label: '6 Player Chess' }], webOnly: true },
  { id: 'rules-six-player', title: 'Rules sheet: 6 Player Chess', steps: [PLAY, { label: '6 Player Chess' }, { id: 'how-to-play' }], webOnly: true },
  { id: 'game-five-player', title: 'Game: 5 Player Chess vs bots (landscape)', steps: [PLAY, { label: '5 Player Chess' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  { id: 'game-five-player-people', title: 'Game: 5 Player Chess, five people (landscape)', steps: [PLAY, { label: '5 Player Chess' }, { label: 'Blue: human' }, { label: 'Yellow: human' }, { label: 'Green: human' }, { label: 'Purple: human' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  { id: 'game-six-player-names', title: 'Game: 6 Player Chess vs the bots with the longest names (landscape)', steps: [PLAY, { label: '6 Player Chess' }, { id: 'pick-bot-1' }, { text: 'School Champion' }, { id: 'pick-bot-2' }, { text: 'The Unbeatable' }, { id: 'pick-bot-3' }, { text: 'The Neighbor' }, { id: 'pick-bot-4' }, { text: 'The Teacher' }, { id: 'pick-bot-5' }, { text: 'Apprentice' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  { id: 'game-six-player', title: 'Game: 6 Player Chess vs bots (landscape)', steps: [PLAY, { label: '6 Player Chess' }, { text: 'Choose time control' }, { text: '5 min' }], boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  { id: 'game-six-player-zoomed', title: 'Game: 6 Player Chess, zoomed in twice (landscape)', steps: [PLAY, { label: '6 Player Chess' }, { text: 'Choose time control' }, { text: '5 min' }, { label: 'Zoom in' }, { label: 'Zoom in' }], boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  // Command #93: 3 Player Chess online. `server` names the answers the page's socket gets (android-matrix-fake-server.mjs): no backend, no account. Web only: the phone's scenario is `threePlayerOnline`.
  { id: 'online-three-player-queue', title: 'Queue: 3 Player Chess online', steps: [PLAY, { text: 'Quick Match' }, { label: '3 Player Chess' }, { label: 'Blitz 5 min' }], server: 'threeQueue', webOnly: true },
  { id: 'online-three-player-room', title: 'Friend room: 3 Player Chess (the host, one friend in)', steps: [PLAY, { text: 'Challenge Friend' }, { text: 'Create Challenge' }, { label: '3 Player Chess' }, { label: 'Blitz 5 min' }], server: 'threeRoom', webOnly: true },
  { id: 'online-three-player-game', title: 'Game: 3 Player Chess online, one player away (portrait)', steps: [PLAY, { text: 'Quick Match' }, { label: '3 Player Chess' }, { label: 'Blitz 5 min' }], server: 'threeGame', boardKind: 'multiSeat', reach: { text: 'Resign' }, orientation: 'portrait', webOnly: true },
  { id: 'online-three-player-watch', title: 'Spectating 3 Player Chess (portrait)', steps: [PLAY, { text: 'Spectate a live game ›' }, { id: 'spectate-multi-seat-matrix-3p' }], server: 'threeWatch', boardKind: 'multiSeat', orientation: 'portrait', webOnly: true },
  // Command #97: 5 and 6 Player Chess online: the queue and the room (portrait and landscape), the list of live games, and the games in landscape, whole and zoomed. The phone's scenario is `sixPlayerOnline`.
  { id: 'online-six-player-queue', title: 'Queue: 6 Player Chess online', steps: [PLAY, { text: 'Quick Match' }, { label: '6 Player Chess' }, { label: 'Blitz 5 min' }], server: 'sixQueue', webOnly: true },
  { id: 'online-six-player-room', title: 'Friend room: 6 Player Chess (the host, two friends in)', steps: [PLAY, { text: 'Challenge Friend' }, { text: 'Create Challenge' }, { label: '6 Player Chess' }, { label: 'Blitz 5 min' }], server: 'sixRoom', webOnly: true },
  { id: 'online-five-player-game', title: 'Game: 5 Player Chess online, one player away (landscape)', steps: [PLAY, { text: 'Quick Match' }, { label: '5 Player Chess' }, { label: 'Blitz 5 min' }], server: 'fiveGame', boardKind: 'multiSeatWide', reach: { text: 'Resign', fixed: true }, orientation: 'landscape', webOnly: true },
  // Command #97c: the last human has resigned, only bots are left and the game is over: the result card with its shared first places, in the side panel.
  { id: 'online-five-player-only-bots', title: 'Game: 5 Player Chess online, over because only bots are left (landscape)', steps: [PLAY, { text: 'Quick Match' }, { label: '5 Player Chess' }, { label: 'Blitz 5 min' }], server: 'fiveOver', boardKind: 'multiSeatWide', reach: { text: 'Only bots were left, so the game ended.' }, orientation: 'landscape', webOnly: true },
  { id: 'online-six-player-only-bots', title: 'Game: 6 Player Chess online, over because only bots are left (landscape)', steps: [PLAY, { text: 'Quick Match' }, { label: '6 Player Chess' }, { label: 'Blitz 5 min' }], server: 'sixOver', boardKind: 'multiSeatWide', reach: { text: 'Only bots were left, so the game ended.' }, orientation: 'landscape', webOnly: true },
  { id: 'online-six-player-game', title: 'Game: 6 Player Chess online, one player away (landscape)', steps: [PLAY, { text: 'Quick Match' }, { label: '6 Player Chess' }, { label: 'Blitz 5 min' }], server: 'sixGame', boardKind: 'multiSeatWide', reach: { text: 'Resign', fixed: true }, orientation: 'landscape', webOnly: true },
  { id: 'online-six-player-chat', title: 'Game: 6 Player Chess online, zoomed in, the chat open (landscape)', steps: [PLAY, { text: 'Quick Match' }, { label: '6 Player Chess' }, { label: 'Blitz 5 min' }, { label: 'Zoom in' }, { text: 'Chat' }], server: 'sixGame', boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  { id: 'online-six-player-resign', title: 'Game: 6 Player Chess online, zoomed in, Resign tapped (landscape)', steps: [PLAY, { text: 'Quick Match' }, { label: '6 Player Chess' }, { label: 'Blitz 5 min' }, { label: 'Zoom in' }, { text: 'Resign' }], server: 'sixGame', boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  { id: 'online-six-player-list', title: 'Spectate: the list with a game of 5 and one of 6', steps: [PLAY, { text: 'Spectate a live game ›' }], server: 'sixWatch', webOnly: true },
  { id: 'online-six-player-watch', title: 'Spectating 6 Player Chess (landscape)', steps: [PLAY, { text: 'Spectate a live game ›' }, { id: 'spectate-multi-seat-matrix-6p' }], server: 'sixWatch', boardKind: 'multiSeatWide', orientation: 'landscape', webOnly: true },
  // Command #93b: the two online pickers themselves (their chip row was judged by no matrix screen). The phone's scenario is "online: Quick Match chips and controls".
  { id: 'online-quick-match', title: 'Quick Match: the game chips and the time controls', steps: [PLAY, { text: 'Quick Match' }], server: 'threeQueue', webOnly: true },
  { id: 'online-create-challenge', title: 'Challenge Friend: Create Challenge, the game chips and the time controls', steps: [PLAY, { text: 'Challenge Friend' }, { text: 'Create Challenge' }], server: 'threeRoom', webOnly: true },
  { id: 'dialog-login', title: 'Dialog: login required', steps: [PLAY, { text: 'Quick Match' }] },
  { id: 'puzzles', title: 'Puzzle (daily, with the tab bar)', steps: [{ text: 'Puzzles' }], glyphs: 4 },
  { id: 'puzzle-training', title: 'Puzzle Training', steps: [{ text: 'Puzzles' }, { text: 'Puzzle Training ›' }] },
  { id: 'puzzle-rush', title: 'Puzzle Rush', steps: [{ text: 'Puzzles' }, { text: 'Puzzle Rush ›' }] },
  { id: 'analysis', title: 'Analysis list (with the tab bar)', steps: [{ text: 'Analysis' }], glyphs: 4 },
  { id: 'more', title: 'More (with the tab bar)', steps: [{ text: 'More' }], glyphs: 4 },
  { id: 'more-login', title: 'Log in', steps: [{ text: 'More' }, { text: 'Log in / Sign up' }] },
  { id: 'more-rating-history', title: 'Rating history', steps: [{ text: 'More' }, { text: 'View Rating History' }] },
  { id: 'more-achievements', title: 'Achievements', steps: [{ text: 'More' }, { text: 'View Achievements' }] },
  { id: 'more-engines', title: 'Custom engines', steps: [{ text: 'More' }, { text: 'Manage Custom Engines' }] },
  { id: 'more-themes', title: 'Board & piece themes', steps: [{ text: 'More' }, { text: 'Manage Board & Piece Themes' }] },
  { id: 'more-licenses', title: 'About: Open-source licenses (command #71)', steps: [{ text: 'More' }, { text: 'Open-source licenses' }] },
  { id: 'more-diagnostics', title: 'Diagnostics', steps: [{ text: 'More' }, { text: 'Diagnostics' }] },
  { id: 'piece-gallery', title: 'Diagnostics: Piece gallery (every theme x 12 pieces x large and game size x every board theme)', steps: [{ text: 'More' }, { text: 'Diagnostics' }, { id: 'open-piece-gallery' }] },
  // Commands #88, #94: the boards of 3, 5 and 6 on fused half-boards. Web only: on the phone it is a manual check (MULTISEAT_SPEC.md section 13). No cell size is asked of the boards of 5 and 6 in portrait:
  // they are played in landscape, where they zoom.
  { id: 'multi-seat-preview', title: 'Diagnostics: the 3-player board (portrait)', steps: [{ text: 'More' }, { text: 'Diagnostics' }, { id: 'open-multi-seat-preview' }], boardKind: 'multiSeat', orientation: 'portrait', webOnly: true },
  { id: 'board-five-player', title: 'Diagnostics: the 5-player board (portrait)', steps: [{ text: 'More' }, { text: 'Diagnostics' }, { id: 'open-multi-seat-preview' }, { id: 'players-5' }], orientation: 'portrait', webOnly: true },
  { id: 'board-six-player', title: 'Diagnostics: the 6-player board (portrait)', steps: [{ text: 'More' }, { text: 'Diagnostics' }, { id: 'open-multi-seat-preview' }, { id: 'players-6' }], orientation: 'portrait', webOnly: true },
];

/**
 * EVERY PIECE THEME the app ships, as literals (command #27c; pieceThemes.test.ts pins that this is exactly the ids of AVAILABLE_PIECE_THEMES, so a theme added to the app without a line here fails
 * a test). A screen that names one of them (`pieceTheme`, with `baseOnly` implied) is opened with that theme as the app's persisted piece theme, and its pieces are photographed on both square
 * colours: the built-in theme by its exact ink, an image theme by its own asset (android-matrix-pieces.mjs `judgeImageCell`).
 */
export const PIECE_THEME_IDS = ['default', 'cburnett', 'merida', 'checkers'];

/** EVERY BOARD THEME the app ships, as literals (command #28: the Ocean squares made Classic's black pieces read white; pieceThemes.test.ts pins this to AVAILABLE_BOARD_THEMES). */
export const BOARD_THEME_IDS = ['default', 'wood', 'green', 'ocean', 'marble'];

/**
 * The 2-player board under every piece theme on EVERY board theme (command #28): the start position, so every kind but the two queens' and kings' second square colour is on both squares (the
 * Bughouse screens cover all twelve on both). The black pieces' BODY must read dark on each (android-matrix-pieces.mjs `bodyLuminance`).
 */
export const THEME_SCREENS = PIECE_THEME_IDS.flatMap((id) =>
  BOARD_THEME_IDS.map((board) => ({
    id: `game-2p-theme-${id}${board === 'default' ? '' : `-${board}`}`,
    title: `Game: 2-player, piece theme ${id}, board theme ${board} (pixels)`,
    steps: [PLAY, { text: 'Classic', nth: 1 }, { text: '5 min' }],
    boardKind: 'twoPlayer',
    pieceTheme: id,
    boardTheme: board,
    pieces: { mode: 'bw', allKinds: true, bothSquares: false },
  }))
);

/** Screens to run: the master list, the piece-theme screens, plus another branch's extra list when given. */
export function allScreens(extra = []) {
  return [...SCREENS, ...THEME_SCREENS, ...extra];
}
