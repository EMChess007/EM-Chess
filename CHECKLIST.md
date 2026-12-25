# EM-Chess — Definition of Done

Applies to every change in this repo or chess-app-backend — a new game variant, a UI tweak, a
backend endpoint, a refactor, anything. Not done until it clears every section below. This
exists because Fog of War cost real hours on problems that should have been caught before it
was called "done" — don't repeat that on anything else.

## 1. Spec before code
- Write 3-5 sentences: exactly what changes, and which existing code/infrastructure is reused
  vs. genuinely new.
- State explicitly how this interacts with existing features it could plausibly combine or
  conflict with (other variants, bots, Online mode, analysis, puzzles) — never a silent
  assumption that it's independent. (Fog of War + Chess960 are explicitly non-combinable today —
  that's the kind of thing that needs to be said out loud, not discovered later.)

## 2. Correctness
- Explicit list of edge cases this change touches, with a test for each.
- For anything chess-logic-related specifically: en passant, promotion, castling, undo/redo, FEN
  serialization/reload (especially if a king can be missing/captured — see Fog of War's
  skipValidation precedent).
- New or updated tests in the matching __tests__ file; add cases to gameModes.test.ts if this
  changes getGameOutcome.
- For any new self-contained rules engine (a variant that reimplements move legality, a new
  draw/insufficient-material rule, …): do a mutation check before calling it done — deliberately
  break one real invariant (e.g. Atomic's pawn immunity to explosions) and confirm the suite
  actually FAILS, not just that it passes when the code is right. Surviving mutants are test gaps
  (the Atomic insufficient-material rule had two on the first pass); note any that are genuinely
  equivalent (cannot change behaviour) instead of silently ignoring them.

## 3. Performance
- Anything on a hot path (every render, every move, every keystroke, a long list) tested against
  realistic scale (e.g. a 40+ move game), not just the happy-path demo. If something recomputes
  from scratch on every render instead of incrementally, flag it before merge — don't wait for a
  lag report to find out.

## 4. Online/backend parity
- If it touches Online mode: client and server logic kept in sync, with their own side-by-side
  tests (the way RoomChessEngine mirrors the client for Fog of War) — not "seems to work in a
  manual demo".

## 5. CI / cross-feature impact
- tsc and vitest stay green.
- If it affects bots: explicit decision on whether Stockfish can be reused as-is or needs a
  custom heuristic — never a silent assumption that "it'll probably work".
- Explicit check: does this break bots, analysis mode, PGN export/import, game history, or
  puzzles? All of those already exist and a new change can break them without anyone noticing.

## 6. Documentation
- A doc-comment explaining why this exists and any non-obvious gotchas, same style as the
  existing code — so the next session (you, future Claude Code) doesn't rediscover the same
  traps from zero.

### Extra, specifically when the change is a new game variant/mode
- Explicit mutual-exclusivity declaration with every other variant. Every variant-wide statement or list
  names ALL of them, the 4-seat games included (4 Player Chess, 4 Player Giveaway, Chaturaji): menu card,
  setup, queue (the queue key is `timeControl|variant`), Spectate list section, rejoin, resume link, result.
- Tournaments (command #65): a new 2-player variant is a tournament variant automatically. App: the flag lives in `OnlineVariantFlags` /
  `variantWireFlags` / `variantFromWireFlags` / `variantTitlePrefix` (logic/onlineVariants.ts) and nowhere else in the tournament screens; backend: one
  entry in `VARIANT_FLAGS` + `NAMES` (src/game/variantFlags.ts) and a case in `scripts/test-tournament.mjs` (`VARIANT_TOURNAMENT_CASES`).
  Only a variant that cannot be room-based (Setup Chess) is added to `TOURNAMENT_EXCLUDED_VARIANTS` / `tournamentUnsupportedError`, with the reason.
- Every clock the mode draws uses the ONE shared formatter, `formatClock` / `formatClockSeconds` in `src/logic/time.ts` (command #73): whole seconds from 10 s up, tenths under it
  ("0:07.4"), `0:00.0` at the end. A 2-player clock counts down in a `ClockStore` through `runClockTicker` (`logic/clockTicker.ts`: once a second above 10 s, every 200 / 250 ms under it) and
  is drawn by `ClockText`; a 4-seat or Bughouse clock is drawn through `shownClockMs` (shared whole-second tick above 10 s, exact instant under it). Never a `padStart`-built "m:ss" of your own
  and never a clock tick in the screen's own state: `clockFormat.test.ts` scans for both.
- Fits the existing pattern: VariantSelector entry, screen prop threading (fogOfWar/chess960/
  setupChess-style), gameResult.ts priority slot.
- Board annotations (arrows/highlights) follow the app-wide invariant in
  `src/logic/annotationLifecycle.ts`: cleared when a MOVE is played, by anyone, and at no other
  time — never keyed to whose turn it is, a turn starting, or a seat being skipped/eliminated/
  flagged without a move. Name the mode's position epoch (classic: the FEN; the 4-seat games - 4 Player Chess, 4 Player Giveaway and Chaturaji -: the ply),
  clear through `useClearAnnotationsOnMove`, and add the mode's no-move turn-advance paths to
  `annotationLifecycle.test.ts`. This applies to Online boards too.
- A mode with a different BOARD (Chaturaji's 8 x 8 square) reaches the screens through the game's geometry
  (`geometryOf(state.rules)`): no UI or client file may name a square, parse one, size the board or map a
  cell through the cross board's module-level helpers (`SIZE`, `squareName`, `parseSquare`, `fromDisplay`,
  `getFourPlayerCellSize`, ...). `chaturajiWiring.test.ts` pins it for the 4-seat files; a new board adds
  its files to that list.
- Screens are tested RENDERED, not only by source scans: the `dom` vitest project (`*.dom.test.tsx`, jsdom +
  react-native-web, `src/test/domSetup.ts` / `domKit.tsx`) renders the real screens against the real engine
  or a server simulator. A new mode adds a menu / setup / game / result test there, with fake timers and
  no wall-clock assertions. What a screen shows that comes from the engine (points, statuses, the result)
  is compared with the engine, never recomputed in the test or the UI.
- Mutation chunks are bounded: at most ~20 mutants per chunk with a hard per-mutant time limit, run one at
  a time with the result written down as it finishes (a long unbounded background run can be lost to a
  suspended laptop). A test that reads a constant from the module under mutation cannot kill a mutant of
  that constant: pin constants as literals.

## 6b. Every new or changed screen passes the Android device matrix (found on a real phone, Blackview Fort 200)
- Every new or changed screen must pass the Android device matrix before it is called done: `node scripts/browser/android-matrix.mjs --profile mini --screens <your screen>` while you work, `--profile quick` (the CI job `device-matrix`) before the PR, and `--profile full` when the layout of the screen changed (the nightly runs it for everything). Add the screen to `scripts/browser/android-matrix-screens.mjs` (steps from a fresh load; its `boardKind` if it has a board) - a screen that is not in the list is not covered. TESTING.md "Android text fit and the Android device matrix" has the criteria.
- Text is `Text` / `TextInput` from `components/AppText`, buttons are `Pressable` from `components/AppPressable`, never react-native's (a scan test fails otherwise): the bundled font, a line height that leaves room for descenders, the font-scale cap and the 44 dp touch-target floor live there. A dense control passes `DenseText` / `maxFontSizeMultiplier={DENSE_MAX_FONT_SIZE_MULTIPLIER}`; board art (a glyph in a cell) is sized from its cell and passes `maxFontSizeMultiplier={1}`.
- A container never has a fixed `height` / `width` for text that can grow: `minHeight`, `flexWrap` on a row of labels, `flexShrink` on a label next to a button. A row of 3+ labels or buttons wraps. `adjustsFontSizeToFit` and a single-line `numberOfLines` on a label that matters are not used (the browser ignores the first and the phone applies it to a wrongly measured box; the second shows "Cha..." instead of the word).
- A screen's content must be reachable at any window size: a scroll view when it can be taller than a landscape phone, or a size gate with its own message (never a clipped View). The root frame handles the side and bottom system areas; a screen that draws full-bleed text or controls handles its own.
- A screen that loads from the server shows a failed load as "Can't reach the server" + Retry (`LoadFailed`), never a spinner that can outlive the request and never a silent empty state. `api/client.ts` gives every request ONE budget of 6 s (`REQUEST_DEADLINE_MS`, retries and body included; only game-save / rating / puzzle writes nobody waits for keep the patient 45 s policy), a socket request that waits for an answer goes through `emitWithin` (`api/socketAck.ts`, 6 s): a bare `socket.emit(event, payload, ack)` on a socket that never connects waits for ever. A new screen that fetches is added to `offlineScreens.dom.test.tsx` and to `scripts/browser/offline-states-e2e.mjs`; the tests that model it use REAL servers (`scripts/browser/offline-servers.mjs`: refused, accepts and never answers, headers then stall, half a body, non-routable, DNS), never only fake timers (they skipped the 45 s of retries that made the phone spin).
- Log in, register and the session check are NOT loads (command #27b): they use the PATIENT sign-in policy (`AUTH_POLICY`, 60 s, one try may wait the whole minute, 502/503/504 and failed connections retried after 1, 2, 4, 8 s) because the Render free tier is asleep after a quiet period and takes up to a minute to answer. The screen shows Cancel at once and "Waking up the server…" after 5 s (`SignInWaiting`, `useSignInRequest`); never two sign-ins in flight; a register that may have created the account (a lost answer, Cancel) signs in with the same password on the next 409 instead of failing. On the ONLINE backend a failed read shows "Server is starting up…" and retries by itself 3, 6, 10 and 15 s apart (`LoadFailed`, `logic/serverStartup.ts`); the local / LAN backend keeps the plain 6 s error. These too are tested against REAL servers that wake after 40 s, never wake, answer 503 or lose the answer (`scripts/browser/auth-servers.mjs`, `apiAuthRealServers.test.ts`, `signInWaking.dom.test.tsx`).
- An icon in the tab bar (or any icon that is a glyph) is a drawn vector (`TabIcon`) in a theme colour token with at least 3:1 against its background in both themes - never a text glyph or an emoji (Android draws some, like the black pawn, in a fixed colour). The device matrix reports a `contrast` issue for a `data-matrix-glyph` icon below 3:1.
- The matrix's text-scale switch follows section 7: `window.__EM_TEXT_SCALE__` (`src/logic/typography.ts` `readEmulatedFontScale`, pinned by `typography.test.ts` and `appText.dom.test.tsx`) is read in ONE function, honoured only on web in a development build (`__DEV__`) and only for a finite value in [0.5, 3] (it scales text; the `maxFontSizeMultiplier` cap still applies), ignored in a release build and on a device, set only by the matrix's own page.
- A piece's colour is checked under EVERY piece theme, not under the default one (command #27c: the phone showed black rook / queen / king white, and every earlier colour test had only ever looked at the built-in vector set). A new piece theme is added to `PIECE_THEME_IDS` in `scripts/browser/android-matrix-screens.mjs` (`pieceThemes.test.ts` fails otherwise), which gives it a 2-player and a Bughouse-dual matrix screen whose pixels are compared with the theme's own images; its twelve assets must pass the tone tests of `pieceThemes.test.ts`. Every drawn piece, vector or image, carries `data-piece` and a "white king" style label (`Piece.tsx`): a piece the matrix cannot find is a piece nothing checks.
- Native-only factors a browser cannot test get a line in the real-phone checklist of the PR: safe-area insets with edge-to-edge and the hidden navigation bar, keyboard avoidance, the real system font and font-size / bold-text / display-size settings (More > Diagnostics > "Run text-fit check" first), touch coordinates (pageX / locationX frames).

## 7. Test-only switches (a knob that exists for tests must not exist in production)
- A test-only environment variable or build-time setting is read in ONE small module, has an opt-in name that says
  what it does, is ignored when `NODE_ENV=production` (one warning at startup that does not print the value), only
  accepts a finite value inside a bound (it can raise a limit, never switch it off), is set only by the test
  stack's own child process (never in a workflow `env`, `.env.example`, `render.yaml` or any deployment config),
  and has tests for: the default unchanged, ignored in production, honoured outside it, no secret read or logged.
- **Auth rate-limit override absent/ignored in production**: `AUTH_RATE_LIMIT_TEST_OVERRIDE` (backend
  `src/lib/authRateLimit.ts`) - `npm run test:authRateLimit` in the backend pins all of the above. The same rule
  for the app: `EXPO_PUBLIC_API_URL` is honoured by dev builds only (`src/api/apiBaseUrl.ts`, `apiBaseUrl.test.ts`).
- **App build-time switch `EXPO_PUBLIC_E2E_BUILD`** (command #46, TESTING.md section 45): opens the e2e helpers in the release-mode Android test APK only. Exact value "1"; set only by `scripts/android/build-apk.sh`;
  the gate is written out as `process.env.EXPO_PUBLIC_E2E_BUILD === '1'` at each of its four sites (a constant imported from another module is not folded out of a production bundle); `e2eBuildSwitch.test.ts`
  scans the configs and exports a production bundle to prove no helper and no test URL is in it. A new e2e helper is gated by the same expression, never by a new variable.
- **A proxy hop count is a measurement, not an assumption** (`TRUSTED_PROXY_HOPS`, backend TESTING.md sections 35-38): any limit that is keyed by client address must be checked on the
  deployed server (`GET /health/client-ip`: `clientIsPrivate` false, `chain` as expected, a spoofed `X-Forwarded-For` changes nothing) before it is trusted.

## 8. Generated mirrors and the mutation harness (Bughouse W0 / W1)
- A module that runs on the client AND the server is GENERATED into the backend, never copied by hand: list it in the directory's `MIRRORED_TO_BACKEND.json`, run `npm run sync:fourplayer` /
  `npm run sync:bughouse` in the backend, commit the result, and keep `--check` in CI. The closure rule applies: a mirrored file imports only another mirrored file (or `../crazyhouse`, which
  has its own verbatim mirror), and the one package allowed in the Bughouse mirror is `chess.js` (`ALLOWED_PACKAGES` in `backend/scripts/sync-bughouse.mjs`; a dependency of BOTH repos).
- The server copy of an engine gets a LOCKSTEP test against the app's (`npm run test:bughouse` in the backend): the same seeded inputs, byte-identical match text after each.
- Mutation runs go through the in-repo harness: `npm run mutate -- <config>` (`scripts/mutation/README.md`): chunks of at most 20 mutants / 20 minutes, one runner at a time, a copy of the source
  with `node_modules` linked and never copied, results outside the repo. A config's mutants carry their reason in the name when they are equivalent; every survivor is killed or proven
  equivalent by a test that pins the proof.
- A rule that is easy to get wrong silently is pinned by a SCAN, not by memory: the board as a required argument is `bughouseBoardArgument.test.ts` (an AST scan of `src/logic/bughouse`).

## 9. A server loop and a bot (Bughouse W2): what the work taught
- A room manager has ONE funnel: every input and every timer goes through the engine's `settle(match, input | null, nowMs)` with one injected monotonic integer clock; a late or stale timer is then `idle`
  and cannot change the outcome. Timers are re-armed from the engine's `runningClocks`, never from a second copy of the deadlines. Tests inject the clock and the timers (`manualTimers`); nothing waits.
- A bot that runs in-process on the one event loop has a WORK budget made of COUNTS (candidates, probes, batches), never a clock; it is measured per ELO tier (p50 / p99 / max printed, only a ceiling
  asserted, best of 3 per decision) and its caps are pinned as literals. A bot is never trusted: every action goes through the funnel, and a faulty answer falls back to the first legal action.
- A message feature is proved by RECORDING every socket's events and inspecting ALL of them (the recipients are computed by the server from the seat map; a payload that names recipients is ignored);
  matchmaking is proved isolated by running the new queue next to every existing one on the same `io` at the same time control.
- A test that reads a number from the module it tests cannot kill a mutant of that number. When a mutation run leaves dozens of survivors, export the pure parts (scoring, probing, ordering) and pin them
  with literals; for the hardest survivors run a DIFFERENTIAL SEARCH (the original and the mutated copy on seeded positions) and pin the first position where they differ.
- Before labelling a mutant EQUIVALENT, write the property that proves it over real positions (and run it); an equivalence argued from the code's shape alone was wrong once (a guard the random branch
  reaches without the engine) and a test killed it.
- A real-socket test must not read "the last" event of a stream that a later, legitimate event can follow (a restarted app's socket ends after its hand-back): read the first event after the cause.
- A test that scans the repo for a switch's name (CHECKLIST 7) must be taught about every new test that names the switch; run the older scans when a new switch test is added.
- The 4-seat real-socket e2e prints 427 only with the second server for the real 30 s fill guard (`FOUR_E2E_REAL_FILL_URL`); without it the guard is skipped and the total is 422. Compare like with like.

## 10. Screens with two boards (Bughouse W3a): what the work taught
- Before labelling a mutant EQUIVALENT, RUN the claim, do not argue it: W2's 31 "equivalent" mutants had 4 wrong labels (a stream draw, a clamp that does act under a slow broadcast, a log level, a guard an existing test already killed). Re-run the labelled ones through the harness with `--match EQUIVALENT` whenever the tests around them change.
- A half-made action on a screen with several boards (a selection, a picked pocket piece, a promotion choice) is tied to the position of ITS board and dropped when that board changes - never when "the match" changes: with bots playing the other board the first tap would be erased before the second. The rendered tests cannot see this (nothing else moves); a browser pass with live bots does. Test it with a bot move on the other board between the two taps.
- jsdom reports a 0 x 0 window (react-native-web reads `document.documentElement.clientWidth`), so `domSetup.ts` starts EVERY rendered test in a 412 x 915 phone window (`DOM_DEFAULT_WINDOW`, pinned by `domWindow.dom.test.tsx`); a layout that depends on another size is tested through `setWindowSize` in `domKit.tsx`. A new rendered test needs no window set-up for the phone case.
- Styles from a `StyleSheet` become classes, not inline styles: a rendered test cannot read a border or a background colour the code sets statically. Give the state an accessibility label ("Board A, deciding board", "pocket, just received a piece") and test that - it is also what a screen reader needs.
- A layout that must fit a window is measured in the browser at that size (the page's scroll height against the viewport), not only computed: the specified boards fit at 800 x 360 but the chrome around them did not.
- A source-pin test of an older screen may fix the exact text of a line you extend (`TimeControlSelectScreen`): extend around it (a caller prop, a second filter) instead of editing the pinned line.

## 11. Two fingers on two boards (Bughouse W3b): what the work taught
- Two simultaneous fingers cannot go through the responder system (a `PanResponder` / `Pressable` grants ONE responder: the second finger is ignored or steals the first). A screen that must take two touches at once listens to plain `onTouchStart` / `Move` / `End` / `Cancel` on each target, tracks every touch by its `identifier` in a book of that target's own, and uses NO responder at all on those targets (a scan pins it: `bughouseDualBoardArgument.test.ts`). Everything that was a `Pressable` on such a screen (pocket chips, the promotion choice) becomes a plain View with the same touch props; a shared `Modal` (the promotion picker) cannot be used either - it would cover the other board - so the choice is drawn over ITS board.
- A touch belongs to the target where it began: events of a touch are delivered to the view it began in, so "start and end on the same board" is a COORDINATE test against that board's own grid (both ends inside it), not an event-target test. The gutter between the boards and the margins are a dead zone by construction (no handler there) and by math (`insideGrid`).
- A mouse is a touch with its own identifier (`pointerType` "mouse" only; a finger's pointer events would count it twice). The page origin of a grid is read when a touch LIFTS (a layout can shift under a held finger; a start-time read is overwritten by it, so it was removed when the mutation run showed it redundant), plus the scroll offset on web, awaited `measure` on a phone: all three are tested (the native path with a `measure` stub on fake timers). A chip of the OPPONENT's pocket must not listen at all: with one reducer per board a tap on it would lift the piece of the side to move (found by a test, fixed: only a usable chip has touch props).
- CDP multi-touch (`Input.dispatchTouchEvent`): the points of a `touchStart` are the ACTIVE points; the points of a `touchEnd` are the ones that LEFT. The script `scripts/browser/bughouse-dual-touch.mjs` drives it on the app's own dev server; Playwright's `touchscreen.tap` is single-touch. react-native-web's own responder store may log "Cannot find single active touch" on multi-touch in dev: it is not ours and changes nothing, but a run that prints it is not "no errors" - the script filters it and says so.
- The spec's block height (8 cells + 96 px) was a plan: the real block (two bars, pockets, the board, the status line) is taller, and the chrome above it is not 88 px. At 412 x 915 the first stacked layout overflowed by 38 px although `getBughouseDualCellSize` said it fits. The stacked dual layout was trimmed (one slim bar, slim controls, compact blocks, controls on their own row because four controls do not fit beside the title at 360 px) and the browser script measures, at every viewport, that both blocks, the boards and every control are fully inside the window.
- A property over a whole screen beats a property over its parts: "each board ends exactly where the same touches on that board ALONE would have left it", run through the rendered screen with seeded interleavings (some with overlapping fingers), found nothing the unit tests had missed but is the only test that would catch a routing mix-up between the two reducers.


## 12. Touch coordinates are in ONE frame (Bughouse on a real phone, command #26)
- A touch position and the rectangle it is compared with must come from the SAME frame. React Native: `pageX / pageY` are relative to the app's ROOT VIEW; `measure()` gives `pageX / pageY` in that frame; `getBoundingClientRect()` on a View ref exists on a phone with the new architecture but answers in WINDOW coordinates (the root view's position plus the viewport offset, negative under a translucent status bar). Web: page coordinates and the rectangle share a frame, so web tests cannot see the difference. A phone never reads `getBoundingClientRect()` for a touch origin (`originSource`).
- Prefer a position that needs no origin: a transparent overlay over the grid that is the touch's target, then `locationX / locationY`. A tap carries both ends in that frame or neither.
- A "phone path" test runs with Platform android AND with every method a phone's node really has (a window-frame rectangle AND `measure`), never with the browser's method deleted: the missing combination is where this hid.
- A dev-only diagnostic (a touch overlay, a log) is loaded from `if (__DEV__) require(...)` in the app entry and registered, never imported by a screen, with a scan that says so (`bughouseTouchDebug.test.ts`).

## 13. Chips that left their strip, and a king that was the wrong colour (Bughouse on a real phone, command #27b)
- A row of controls whose HEIGHT or POSITION decides where the board is drawn never depends on how the phone's layout engine measures a wrapping flex child. The pocket was `flex: 1; flexWrap: 'wrap'` in a bar: with two kinds of piece the chips stacked vertically and one was drawn over the top rank of the board, on the phone only (the browser's flexbox grows the bar, so the web matrix passed). A strip is ONE row that never wraps, clips what it holds (`overflow: 'hidden'`), has chips of COMPUTED widths (`logic/bughousePocket.ts`, from the MEASURED strip and row) and gives the seat's name up before the pocket (`showSeatName`). A fixed-size row of board art may have a fixed height; text beside it may not.
- Whatever a phone can show that a test fixture did not is a permanent matrix scenario, not a temporary patch: the worst case (`bughouse-full-pockets-*`: every pocket holds all five kinds up to 16, a promoted piece on each board) runs in every profile, with `pockets: true` (the `pocket` check: one row, inside its strip, no rectangle on the board, a clock, a status line, the name beside it, or another chip). A fixture is a test-only switch (section 7): `window.__EM_BUGHOUSE_FIXTURE__`, read in ONE function (`readBughouseFixture`), web + development build only, a closed set of names, one warning that does not print the value elsewhere.
- A chess piece is never a font glyph. The bundled Inter has no chess glyphs, so every piece came from whatever font the phone fell back to, and "black" looked white. Pieces are vectors (`components/pieceArt.ts`, `PieceIcon`, `Piece`; the 4-seat boards too) with the fill and outline written as literals, marked `data-piece` / `data-seat-piece` so a test reads the kind and colour a screen RENDERS (`pieceColours.dom.test.tsx`) and the device matrix reads the PIXELS on both square colours (`pieces:` in the screen list, `android-matrix-pieces.mjs`; `androidMatrixPieces.test.ts` proves a black king drawn white is reported).
- A width computed from a MEASURED container is one layout late. If something beside it can change size by itself (a clock whose text gets wider), the child must also be able to give way in the same layout: `flexShrink: 1` with a `minWidth`, never a rigid computed width (command #87b, TESTING.md section 57). The matrix judges every `pockets` screen with each clock one digit wider.
- An empty list shows nothing, never a placeholder character that sits next to a label ("Board A · Black –").
- Mutation of layout code is possible in jsdom: react-native-web keeps each view's `onLayout` handler on its DOM node (`__reactLayoutHandler`), so a rendered test hands the strip and the pocket row the widths a phone would measure (`bughousePockets.dom.test.tsx`).

## 14. Piece colours that only a phone can see (command #27d): what the work taught
- A piece image is never a base64 data URI. The built-in image themes are BUNDLED files (`assets/pieces/<theme>/<key>.png`, imported by the generated `src/logic/pieceAssets.ts`, made from `src/data/pieceSets.json` by `scripts/generate-piece-assets.mjs`, `--check` in `pieceAssets.test.ts`); a custom theme is 12 files in the app's own folder (`piece-themes/<unique id>/<key>.png`, `customPieceFiles.ts`, `pieceFileStore.ts`) and its record keeps file URIs. Every `<Image>` of a piece takes its source from `pieceImageSource` (a scan pins it). The browser keeps data URIs for custom themes (it has no file system).
- A vector piece's paint is written out in full (`piecePathPaint`: fill, fill opacity, fill rule, stroke, stroke opacity, width, join, cap, and the svg's own `color` and `opacity`) and is a function of the piece's COLOUR only; the drawing modules import no square or board-theme module (`pieceIcon.dom.test.tsx` renders a piece in front of both square colours and compares the markup).
- What a browser cannot show, the PHONE shows: More > Diagnostics > Piece gallery (every theme x 12 pieces x light and dark square, the pocket chips, three colour probes, the system colour scheme, the build identifier in its fixed header). A change that touches how a piece is drawn is not "done" until a screenshot of that screen per theme exists; the build identifier (`app.config.js` -> `scripts/build-info.cjs` -> `src/logic/buildInfo.ts`, at bundle time) says which commit it came from.
- A long matrix run is RESUMABLE: `--progress FILE` writes every finished screen of a page group at once and a restart skips it (`android-matrix-progress.mjs`). Always `export E2E_BROWSER_PATH=/opt/pw-browsers/chromium` before a browser script.
- A cause that cannot be reproduced is written down as UNPROVEN with the evidence for and against (TESTING.md section 43), never as a finding; the instrument that will prove it (the gallery's probes) goes in with the change.
- (#28: the instrument settled it - the probes stayed dark on both squares, so "Android recolours bitmaps" was FALSE and the probes and the lock-to-light buttons were removed. The causes were in the art.)

## 15. A piece is judged by its BODY, on every board theme, at game size (command #28): what the work taught
- A mean tone says nothing about a piece whose body is half light bands (Merida's black king passed "mean <= 100"). Judge the BODY: the shape eroded by the outline width, its median and its dark / light shares (`pieceBodies.test.ts`), and from a photograph the median luminance of every pixel that is not the square (`bodyLuminance`, `BLACK_BODY_MAX`). Every black piece must read dark at 32 dp on the light and the dark square of EVERY board theme and on the pocket chip; a new board theme or piece theme is added to `BOARD_THEME_IDS` / `PIECE_THEME_IDS` (the matrix runs piece x board).
- A piece never has a light edge on its dark side: black = dark fill + thin dark-grey outline, white = light fill + thin dark outline, at most 1 dp at 32 dp (`PIECE_OUTLINE_WIDTH`). Chips holding a vector piece use the ONE mid-tone `PIECE_CHIP_BACKGROUND`. A near-white fill on a light square is 20-30 from it: the pixel judge uses a finer threshold for a white piece, so "the fill is the square" never hides a missing piece.
- A piece-colour check on a screen where bots keep playing judges only a position that stood still (command #56): the web check treats an UNMOUNTED piece element as gone (`isConnected`; a detached element still answers its old `data-piece`), the Android check reads the app's position before the photograph and after it and judges only the cells identical in both (`stableCells`), and never the start position there. A "black piece drawn white" on a Bughouse board that appears once and not on the next run of the same commit is first a stale photograph; the colour tolerance is never loosened for it.
- Edit the art in `src/data/pieceSets.json` through a script (`scripts/darken-merida-black.mjs`, idempotent, `--check`) and regenerate the bundled files (`generate-piece-assets.mjs`); never hand-edit a PNG.

## 16. An online Bughouse client (W4): what the work taught
- The server is the only authority: the client never plays a move it sent. `bughouseOnline.ts` applies a snapshot only at `seq + 1`, one action is in flight, and the clocks are `serverNowMs + local time since arrival` (differences of the LOCAL clock only). A test that needs the "other order" (snapshot before ack, ack before snapshot) pins both.
- Reuse the Local game screen through a binding (`online`): the layouts, touch input and result card are one code path; the online-only parts (session, queue, leaving, resigning) wrap it. A half-made selection is dropped when an online action is SENT (the position will not change until the snapshot).
- Every wait has a limit AND an owner: `emitWithin` 6 s, a sentence, ONE Diagnostic Log line, a way out (Retry in the queue and after a failed rejoin; a move reads the room again). A fake socket with `silence(event)` (src/test/fakeBugSocket.ts) is how a test says "no answer".
- The integration test uses the app's own session class on real sockets against a private copy of the real server (`backend/scripts/test-bughouse-client.mjs`); the browser test drives two real pages through the UI and compares BOTH boards of BOTH screens with the server's spectator stream after every action (`backend/scripts/e2e-browser/bughouse-online.mjs`). A queue of one human waits for ever (by design): the phone needs a second human - `npm run bughouseBuddy` in the backend.

## 17. Android is tested on Android (command #29): "done" means `android-e2e` is green
- **No report may say "done", "ready" or "green" unless the `android-e2e` check (`.github/workflows/android-e2e.yml`) is green on the FINAL commit** of the branch, with the run's link in the report. Chromium-only checks (the web matrix, the `dom` project, the CDP scripts) are necessary and were not enough: every Android-only bug of command #20-#28 passed all of them. A red `android-e2e` is a finding to fix or to explain with its screenshot, never a check to re-run until it passes.
- A WIP push may skip the local pre-push gate (`SKIP_PREPUSH=wip git push`, logged in `.git/pre-push-skips.log`); a report must then say so, and the final commit is never pushed that way.
- A new or changed screen is added to `scripts/browser/android-matrix-screens*.mjs` (the steps are read by BOTH the web matrix and `scripts/android/e2e.mjs`, which taps the same text / label / testID on the emulator), and a screen that needs a login or a backend gets an online scenario in `scripts/android/e2e.mjs`.
- What the run cannot see is written down in TESTING.md section 45 ("what android-e2e does not cover"), not assumed.
- A test-only switch the run needs (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_E2E`) is set on Metro's own process by `scripts/android/metro.sh`, never in a workflow `env` (section 7).

## 18. Reading an app from outside (command #30): what the green android-e2e taught
- **Never read a file a failed command may not have written.** `uiautomator dump && cat file` returned the previous screen's tree for a whole day of runs; the file is removed first, and the tool's own message is kept and counted (`accessibility dumps that failed`).
- **State comes from the app, not from a screen it may not be able to describe.** The e2e build reports every board's position, selection, last move and rectangle to the driver (`src/dev/e2eBeacon.ts`, CHECKLIST section 7 rules, registered through `devOverlayRegistry.ts`); the tree and the photograph confirm. A new screen with a board mounts the probe; a new test-only address is written and PINNED by a test that parses the line that sets it (a missing space made the whole beacon dead for two runs).
- A judge is **calibrated before it is trusted and before it is turned on**: draw the old and the new art offline (`scripts/android/calibrate-pieces.mjs`), choose the limit between them with margin, pin the limits as literals, and read the photographed numbers off the first run (they matched). A judge that compares a photograph with the repository's own copy of the art can never fail on a bad copy.
- **A proof is a pair**: the current code GREEN and the reverted code RED in the check that is meant to catch it, and nothing else RED. It needs the failing condition to exist in the run first (the emulator is edge-to-edge; the status-bar frame is created on purpose and the run FAILS if the app does not report it). Run the proofs AFTER the branch's own run, not beside it: 21 concurrent jobs slowed the emulators enough to fail unrelated blind scrolls.
- A red run is read from ONE short log (the aggregate job's digest), not from artifacts nobody can open and not from 3000 lines of service-container output.
- The stopwatch of a time limit starts at the action it limits (the last tap), never at the start of the path that leads to it.

## 19. Zero known vulnerabilities in the dependencies (command #31): "done" means `security-audit` is green
- **No report may say "done", "ready" or "green" unless the `security-audit` check (`.github/workflows/security-audit.yml`, in BOTH repos) is green on the FINAL commit** of the branch, with the run's link in the report. It runs `npm ci` and a bare `npm audit`: every severity (low included), production AND development dependencies, no `--omit`, no `--audit-level`, no `continue-on-error`. It also runs every Monday, because a new advisory against a package we already ship needs no commit of ours.
- "Accepted risk" does not exist. A red run is fixed, in this order: (a) upgrade the direct dependency to a fixed, compatible version (`npx expo install` for Expo-managed packages); (b) an npm `overrides` pin of the transitive package, after the parent's tests and the build pass with it; (c) remove the dependency, or replace it with a maintained one that does the same job; (d) a minimal reviewed patch (`patch-package`) or a vendored copy, with a test that proves the vulnerable path is closed. If none of them works without breaking the app, STOP and report that one item with the concrete options. Never `npm audit fix --force` (it upgrades across majors behind our back; a test scans for it).
- `securityAudit.test.ts` pins the guard's shape (the job, its bare audit, the weekly schedule, the grouped Dependabot config, the overrides, the single `@sentry/cli`), so it cannot be weakened quietly. Dependabot SECURITY updates are grouped into one pull request (`.github/dependabot.yml`); version updates stay off, an Expo project upgrades by SDK.
- Install scripts are decided, not ignored: npm 11 skips a dependency's install script unless `allowScripts` in `package.json` says so, and warns about every package it has no entry for. `@sentry/cli` is denied on purpose (`false`): 3.x ships its binary as the optional platform package (`@sentry/cli-<os>-<cpu>`), the postinstall only downloads a fallback. A new package with an install script gets a reviewed entry (`npm install-scripts approve <pkg>` or `deny`), and `npm ci` must print no "install scripts not yet covered" warning.
- A secret that ever reached git is rotated by the owner, not "removed": the history is scanned (gitleaks) and a finding is reported by file and rule, never by value.

## 20. Lag is counted, not felt (command #33): what the phone's "it lags" taught
- A hot-path component is judged by COUNTING its renders for the interaction (`src/test/renderCounter.tsx`, `renderBudget.dom.test.tsx`): a clock tick, a selection, a drawn arrow. A tick of a clock never re-renders a screen: the instant lives in a store that only the text that draws it subscribes to (`components/NowClock.tsx`). A `memo` is only real if its props are: a closure or an object built in the parent's render defeats it, so the screen passes `useStableCallback` handlers, constant empty lists and memoized objects - and a memoized child never receives a callback that is NOT stable (it would call a stale closure).
- `android-e2e` has a performance budget (slice `large-perf`, `scripts/android/lib/perf.mjs`): the app times its own inputs (end-to-end build only); judge the MEDIAN against the limit and the p95 against a looser ceiling (eight samples make p95 the worst one), the thread's lateness in idle windows only, and never push a proof branch NEXT TO the branch's own run (22 emulators at once made both runs worthless - section 18 said so).
- A page must be readable from ONE short log: a failing check prints its numbers, not only its sentence.
- The result card of a finished game is on the visible screen without scrolling (`GameScreenBody` `resultShown`, the Bughouse screen's scroll to the end), and the Android run fails if it is not.
- A project's own `postinstall` is not a dependency's script: `allowScripts` does not govern it. Whatever a clean `npm ci` must leave behind (the generated Prisma client) is made by the project's own `postinstall` and proved by a job that installs WITHOUT any manual generate (`check:cleanInstall`).

## 21. One-off messages expire, and nothing sits under the host's gear button (command #34): what the phone's two bugs taught
- A one-off message (a cancelled premove, a refused move or action, a declined draw offer) is not state: it goes at the NEXT MOVE by either side (the board's position epoch, the same one the annotations use) or after `NOTICE_TTL_MS` (5 s), whichever comes first. Every screen routes such a line through `logic/useTransientNotice.ts` (`useTransientNotice` for a flag the screen owns, `useExpiringNotice` for text that lives in a reducer or a wrapper; `usePremove` takes the epoch). `transientNoticeWiring.test.ts` scans the screens so a new premove screen with its own `useState` notice fails; `useTransientNotice.dom.test.tsx` and `bughousePremove.dom.test.tsx` render it with fake timers. The 2-player screens had kept the line "until the next premove or Cancel" - dozens of moves.
- The host (Expo Go) floats a round gear button over the top right corner. Our code cannot see it and a release build has none, so it is a LAYOUT CONTRACT: no tappable element is hidden by `GEAR_ZONE` (72 dp wide, down to the top inset + 64 dp; `scripts/browser/android-matrix-def.mjs`): the zone may cover at most a quarter of a control's area and never its centre - a corner of a wide menu card is fine (the first emulator run flagged the Play menu's cards at 4 - 16 %), a chip is not. A header row with controls on its right keeps `GEAR_RESERVE` (80 dp, `components/gearReserve.ts`) free. The web matrix reports `gear` on every screen and profile; `android-e2e` judges EVERY tree it reads (`gearIssues`, one check "gear zone" at the end of the run). Both judge a control **where it stands at rest** (command #71b): the web matrix adds scrolled ancestors back (#35b); android-e2e, which cannot read a scroll offset, sets aside the controls INSIDE a scroll view in the trees read after its OWN vertical swipe of that screen (their at-rest place was judged before the swipe; a tap that changes the screen, a launch or Home ends the mark), and still judges everything outside the scroll views (headers, bars). PR #56: the swipe to "Diagnostics" rests More at its end, and the new About section lifted the Dark mode switch into the zone. The zone's exact place on the real phone is UNMEASURED (it is a generous guess): the phone checklist asks for the first measurement.

## 22. One list, one picker, one room manager (command #35): what the icon, the time controls and the 4 Player Variations taught
- **The app icon is made from ONE source** (`assets/brand/em-chess-icon-source.png`) by `scripts/brand/generate-icons.py` (never hand-edited files). `iconAssets.test.ts` pins every configured path, size, the adaptive layer's 66 dp safe circle, the colour background (no `backgroundImage`) and that `expo-splash-screen` is configured: SDK 58 draws NO native splash without that plugin (a top-level `splash` is only for the web). `android-e2e` photographs the launcher entry and judges its pixels (`lib/launcher.mjs`, proved on the real art through a circle and a squircle mask on a light and a dark launcher).
- **A choice that every mode offers is one definition and one component.** The time controls are `TIME_CONTROLS` (`logic/timeControls.ts`) drawn by `components/TimeControlSections.tsx`; no screen has a list, a filter, `excludeCategories` or `onlyIds` (`timeControlsEverywhere.test.ts` scans every screen and pins the 21 ids and labels as literals). A mode that cannot play a control says so in its ENGINE, not by hiding a button. When a list must exist in a mirrored module (Bughouse), the mirror's copy is a literal pinned equal to the app's list by a test.
- **"No time limit" and Daily need decisions in every engine**, not only a button: `initialMs: 0` = no clock (`runningClocks` empty, no flag, no increment), a 4-seat room with a DISABLED clock arms no timer, the 2-player server refuses a clock above 14 days (a `setTimeout` above 2^31 - 1 ms fires AT ONCE), a Daily game is never forfeited for a disconnect. **A Daily game that lives in server memory ends with the server's next restart**: the pickers say so in a visible note until the games are persisted (not built; TESTING.md section 51 has the plan and the size).
- **Generalise the manager, do not write a second one.** `backend/src/game/friendRooms.ts` is the ONE friend-room manager (code, life, cap, one room per user, the join limiter, every leaving case); Bughouse is its two-member instance with every W6 check unchanged, the 4-seat games its four-member one. What differs (the view, the sentences, the pair queue) is injected. A new family adds an instance and a wire file, never a copy.
- **A code the player types once is tried against every service that could own it** (`logic/friendCodeJoin.ts`): the order, the one shared sentence, and the cost (a code of the second or third kind counts as a failed guess against the first one or two, each with its own limiter) are written in the module and pinned by `friendRooms4.test.ts`. A refusal about the PLAYER ("you already have an open room") ends the search and is shown as it is.
- **A rename of what the user sees is a repository-wide scan**, not a search for one word: titles, rules sheet text, headers, the Spectate list, invite messages, the server's sentences (mirrored: change the app source, run the sync), accessibility labels, the matrix steps, the android-e2e steps and both repos' browser scripts all named the old words. "Bughouse" stays the internal id (wire, files, test ids).
- **A step in the matrix or in android-e2e names a control by the label the screen gives it** (`Blitz 5 min`, `Crazy Bughouse`), so adding a control or a chip to a list never changes the index of the others; `getAllByText(/^\d/)[0]` ("the first preset") stopped being the first preset the day a chip started with a digit.

## K13. Licences: nothing ships that we may not ship (command #71)
- The app is **GPL-3.0-or-later** (`LICENSE`, `COPYING`), Copyright (c) 2026 Emmanouil Kyriakis, because it bundles Stockfish (GPL-3.0). Everything it ships must be
  GPL-3.0-compatible; the backend is "All rights reserved" and takes **no GPL code** (permissive licences only).
- `npm run check:licenses` (CI `test` job, both repos) fails on a package licence outside the allow-list: MIT, MIT-0, ISC, BSD-2/3, Apache-2.0, 0BSD, CC0-1.0, Unlicense,
  Python-2.0, BlueOak-1.0.0, plus GPL-3.0-compatible ones in the app only. A package with no licence field, or a build tool outside the list, is decided by hand in
  `scripts/check-licenses.mjs` with the reason read from the package's OWN files (`@sentry/cli` FSL-1.1-MIT: build-time only, never shipped).
- Every third-party thing that ships is in `THIRD_PARTY_NOTICES.md` (name, version, licence, source, required notice) and in the app (More -> About -> Open-source
  licenses). npm list: `npm run notices` after any dependency change (`licenseNotices.test.ts` / backend `npm run test:licenses` fail until you do). Art, fonts,
  sounds, engines, data: `src/data/thirdPartyAssets.ts`, with where the licence was READ. A source that cannot be proven says UNPROVEN - never assumed from memory.
- Never add art or data from a site without its licence (Lichess's own piece sets are mostly CC BY-NC-SA: NOT usable). Platform terms count too (GitHub: K14).

## K14. CI economy: everything tested before merge, far fewer times (command #71)
- Why: the GitHub account was suspended for three weeks over the volume of Actions runs (eight emulators on every push, nightly runs that failed every night, reruns).
- Order of a task: ALL related tests locally -> push -> open the PR -> LAST step `gh pr edit <n> --add-label e2e`. The eight emulators (`android-e2e`) run only on a PR
  carrying that label (once, then on every new commit of that PR); without it the required check is RED with "add the e2e label when the PR is ready" - never skipped
  (a skipped required job counts as passing). No push runs emulators.
- A branch runs CI only through its PR (`push` runs only on master / main); every push / PR workflow cancels its previous run (`concurrency`).
- No schedule except the weekly `security-audit`; the full device matrix and the backend fuzz are `workflow_dispatch` only, started only when the user asks.
- Never rerun a job; a red run is read, fixed and pushed once. `ciEconomy.test.ts` (app) and `npm run test:ciEconomy` (backend) pin all of this.

## 23. A picker is one scrolling page, and a red slice is read from its own log (command #35b): what the red android-e2e taught
- **A screen with a chip row above a long list scrolls as ONE page.** The Online, Challenge and Tournament pickers kept the game chips above their `ScrollView`; with 17 chips on a 360 x 640 phone at font scale 1.3 the list had a sliver and a swipe that began on the chips moved nothing, so "Blitz 5 min" could not be reached by a finger. A control above a list is inside the scroll view unless it is one line; `pickerScrollWiring.test.ts` pins the three screens; the matrix and android-e2e steps reach a control by scrolling the whole page.
- **The aggregate job names the LAST failures, not the cause.** The report said "offline: Leaderboard / Spectate list"; the slice's own log had seven failures, the first of them four steps earlier. Read the slice's log from its first FAIL.
- **A failed read is not an empty screen.** `dump().catch(() => [])` turned "could not get idle state" into "the result card is below the fold". A check that judges a screen from a tree says "could not be judged" when the tree could not be read, retries it patiently, and photographs a screen that really lacks what it looked for.
- **A one-time decision (Resign) is kept until the server has it (command #90b).** One emit is lost on a connection that died silently, and refused when it overtakes the rejoin. It waits for a connection that holds the seat, is sent again after a rejoin, and is bounded. A game clock runs on `steadyNow`, never on `Date.now()`.
- **"0:00" on an android-e2e screen is frozen text, not a time.** Read the clocks from the beacon (`appClockWords`). A scenario ends its own match on the server even when it failed (`endBughouseGame`).
- **A scenario that starts a match leaves it saved for a rejoin, and the app reopens it at every launch.** The next scenario begins with a fresh signed-in app (`freshSignedIn`).
- **A one-off message is timed by the app's own reports, not by accessibility trees.** A tree costs 2 - 3 s and its snapshot instant is unknown, so "gone at the next move" and "gone within 5 s" could not be told apart (two rounds ended "NOT DISTINGUISHING"). The test-only `notice` beacon channel (`useE2eNoticeReport`, registered only in the end-to-end build, CHECKLIST 18 / section 7 rules, pinned in `e2eBeacon.test.ts`) gives the instants.
- **A check of a dev-only control is judged without it.** The dual-board height check at 800 x 360 failed only because the development build's "Touch debug" switch wrapped the bar; the script hides it for the measurement (and shows it again - a node React owns is never removed). A scripted opponent for a scenario (`premove-opponent.mjs`) is a plain guest on the LOCAL backend, refuses any other URL, and has its own guard test.
- **A job that stops at its first failing step hides every step after it.** The backend `CI` was red for a pinned sentence after the rename, and nothing after that step had run in CI since: after a rename, run the whole job's steps, not one test.
