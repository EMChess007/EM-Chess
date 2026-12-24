# EM-Chess — known issues / TODO

Tracked items that are real but deliberately NOT part of whatever change found them. Each entry says
what is wrong, how it was verified, and where to start fixing. Remove an entry when it is fixed.

## Capablanca online (command #83, C6b): what is still open
- Device matrix (CHECKLIST 6b) for the ONLINE and SPECTATOR Capablanca screens (`CapablancaOnlineGame`, `CapablancaSpectatorView`) is NOT added: the matrix
  (`scripts/browser/android-matrix.mjs`) reaches screens only as a guest without a backend, and both screens need a live room. Next step: a matrix step that answers the
  socket itself (Playwright `routeWebSocket`, installed before the first load) with a recorded `match_found` / `spectate_game` answer, then two entries with
  `boardKind: 'capablancaLandscape'`, `orientation: 'landscape'`, `webOnly: true` like `game-capablanca-landscape`.
- The Android scenario `online: Capablanca game, spectator, rejoin (landscape)` + the CRC one (`scripts/android/e2e.mjs`, `capablancaOnline`) were written without an emulator
  (the cloud VM has no KVM); the opponent + spectator script was proved against a local backend. Their first proof is the PR's `android-e2e` (online slice).
- Command #84c: the scenario now uses `scripts/android/capablanca-opponent.mjs` (this repo; it can be paused and numbers every move). `backend/scripts/capablanca-opponent.mjs` is no longer
  called by anything but its own guard test (`backend/scripts/test-premove-opponent.mjs`): remove both parts in the next paired backend change.

## Engine bridge watchdog (command #51): what is proved and what is not

**Proved (tests):** `initEngine` rejects after 10 s when BRIDGE_READY never comes and a failed init is not cached (`engineBridgeWatchdog.test.ts`); a lost WebView (synthetic `__EM_BRIDGE_RESTARTED__` / `__EM_BRIDGE_FAILED__:` lines from `bridgeSupervisor.ts`) fails pending waits at once, the restarted bridge re-handshakes, a second loss surfaces an error; `BotGameScreen` retries once on a fresh bridge, then shows the error + Retry (`botGameEngineWatchdog.dom.test.tsx`); the Android harness prints a filtered logcat + the app's engine Diagnostics lines when the bot does not answer (`androidEngineEvidence.test.ts`).
**UNPROVEN:** that the CI hang ("bot did not answer in 30 s") IS a dead/never-loaded WebView (the next red run's log will say: look for `bot silence (...)` in the job log); that the real `react-native-webview` fires `onRenderProcessGone` / `onContentProcessDidTerminate` / `onError` in that case (not exercised on a device); the 10 s READY timeout on a very slow phone (a spurious timeout costs one automatic retry, then Retry). `EngineVsEngineGameScreen` / Analysis / hints get the adapter timeout and the bridge remount (an error instead of a hang) but no Retry button.

## Flake close-out (command #66): what is done and what is left

- **Done (PROVEN):** Play-menu rows by testID (`play-<card>-<variant>`, `playMenuIds.dom.test.tsx`); the online Bughouse screen re-rendered every second while idle (`bughouseIdle.dom.test.tsx`).
- **UNPROVEN, item 1:** that the 1 s re-render was what kept `uiautomator` from "idle". A render with identical output changes no native view, so the other candidate stands: `uiautomator dump` waits for ~1 s with NO accessibility event, and the Bughouse screen has a running clock text on EACH board (two texts changing at different phases, and every 250 ms under 10 s), so the window may never be quiet for 1 s. **Command #69: the evidence is now collected** (still UNPROVEN until a red run prints it): the e2e build (behind the existing `isE2eBuild()` gate, nothing in any other build) reports the Bughouse clocks on the beacon channel `bughouse-clocks` (`src/dev/e2eBughouseClocks.ts`: running boards and seats, ms left per seat, at most once a second unless the running set changes), and on every "could not get idle state" the harness prints `[dump failed] ... | bughouse clocks: running on A+B (seats 0, 2); ms left ...` (`scripts/android/lib/idleStateEvidence.mjs`, `device.mjs`, up to 12 lines). Tests: `e2eBughouseClocks.test.ts`, `androidIdleStateEvidence.test.ts`. Read it: clocks running on BOTH boards at every failure (and none when the dump succeeds) supports the candidate; a failure with NO clock running refutes it.
- **Command #71c, item 1 measured (PR #56, 4fb6731, job "emulator (online)"):** every dump on the online Bughouse game failed, also with every clock at minutes. PROVEN in `bughouseClockUpdates.dom.test.tsx`: the clock texts re-rendered on every 250 ms tick (4 commits a second, 16 clock renders, stopped clocks too) - fixed (`useNowValue`: a clock re-renders only when its shown text changes; now 1 commit a second). The same test proves that the TEXT changed only 2 times a second before and after (React writes an identical string to no node): so the extra renders were JavaScript cost, not what the dump waited for. What remains is by design: a running clock changes its text once a second and `uiautomator dump` waits for ~1 s with no accessibility event, so a screen with a running clock is never "idle" (UNPROVEN on a device that each text change sends one event). The harness therefore reads this screen from the beacon: the scenario plays 60 minutes (no seat can flag) and never acts on a game that may have ended (`lib/bughouseGameOver.mjs`, the clock report now carries the result). The 2-player screens tick a whole screen once a second (`useChessClock`, `OnlineGameScreen`) and the 4-seat ones 4-5 times a second (`useFourPlayerClock` 200 ms, `useFourPlayerOnlineGame` 250 ms): not changed here, the next lag item.
- **Command #71d (PR #56 head 6da4999, job "emulator (online)"):** with the 60 min control the game did not end, yet every dump on the online Bughouse game failed. Fixed and measured: every Bughouse clock (both boards and the thumbnail) is drawn at ONE shared whole-second tick above 10 s (`bughouseClockText`; tenths under 10 s unchanged) - text-change batches in 10 s went 20 -> 10 with 2 running clocks (gaps 250/750 ms -> 1000 ms) and 30 -> 10 with 4 (`bughouseClockTick.dom.test.tsx`). The online 4-seat screen likewise (`displayTickOf` in `useFourPlayerOnlineGame`): clock + a grace countdown 20 -> 10 batches, 40 -> 10 commits (`fourPlayerClockTick.dom.test.tsx`). STILL EXPECTED TO FAIL, by evidence from the same job's beacon: board A had NO human (seats 0 and 1 = the two fill bots, used 31.6 s each in 63 s) and played about 2.3 plies a second (fullmove 232 at 20:51:41, bare kings, halfmove clock 141), while board B (the phone and the buddy) stood at the start position for 202 s: the screen changes every ~430 ms from the bots' moves alone, clocks or not. Next step (not done, needs a decision): seat the buddy so that no board is bot-vs-bot in the e2e, or a test-only bot think time (CHECKLIST.md section 7), or read that screen from the beacon only. The clocks stay visible to accessibility and run in the e2e build.
- **Command #72, the 2-player clocks (DONE, the lag item #71c left open):** the 2-player screens kept the tick in the screen, so the WHOLE screen re-rendered once a second. MEASURED in `twoPlayerClockRenders.dom.test.tsx` (real screens, fake engine / socket / timers, a 5 min clock running, 10 s played in 250 ms steps; screen renders = renders of the `ScreenHeader` each screen draws unmemoized): BEFORE, screen renders in 10 s = 10 on LocalGameScreen, 10 on BotGameScreen, 10 on EngineVsEngineGameScreen, 10 on OnlineGameScreen (one a second); clock text changes 10, at 1000, 2000 ... 10000 ms. AFTER: screen renders 0 on all four; clock text changes 10, the same instants. How: the seconds live in a store (`logic/clockStore.ts` `createClockStore`, a `NowSource`, no React Native import), the tick and the flag stay in `useChessClock` / the online screen, and `ClockText` draws a line through the SAME `NowProvider` + `useNowValue` as Bughouse (#71c), so it re-renders only when its text changes (`m:ss`, whole seconds; the 2-player clock never had tenths). `useChessClock` keeps its API (`whiteSeconds` / `blackSeconds` are now live getters, `store` is new) and re-renders its screen exactly once, when the flag falls (`useChessClock.dom.test.tsx` pins tick, flag order, increment, `consumeTime`, `autoTick: false`, reset, no clock). Only one 2-player clock runs at a time, so "all running clocks on one tick" is trivially true there (one store, one tick). SpectatorGameScreen has no tick at all (its clock lines change only on a server `spectator_move`), so nothing to fix. NOT changed, still open: the 4-seat screens (#71d did their text; `useFourPlayerClock` 200 ms is a separate item) and PuzzleRush's own countdown (a one-player timer, not a 2-player clock). One deliberate difference: a bot's `remainingSeconds` is now read live when it chooses its move (it used to come from the last render, up to 1 s stale).
- **Not reached, items 2-4:** the Bughouse piece-colour flake, the online flakes (Quick Match picker, "Create Challenge", stale beacon), large-perf lost taps. The latest master red run (44876385559) had none of them; it had a NEW one: large-screens-1 `bughouse-setup` / `bughouse-game-dual` "cannot find Play" with the More screen still shown (the step after `more` did not return Home). large-perf stays informational.
- **Command #66b, PROVEN + fixed (harness):** the cascade. `toHome` tapped the tab bar's Home, slept 700 ms and returned unverified; a Home tap that did not take left the next scenario on More (PR #50 small-screens-2 after the `more-diagnostics` evidence, master 44876385559 after `more`). `toHome` now goes through `scripts/android/lib/goHome.mjs` (returns only on a tree that IS Home, retaps a lost tab tap, else a fresh start, else throws), and every failed scenario and evidence collector returns to a verified Home (`androidGoHome.test.ts`).
- **Command #66b, UNPROVEN:** WHY tab-bar taps are lost (Analysis -> More twice, More -> Home after a back). What the log shows: the label is on top at the tap point, no overlay in the photograph, runner healthy, no crash; swipes of the More list worked while tab presses did not; the taps were never applied later (the screen was still Analysis a minute after three taps), so a merely busy JS thread does not explain it. Next evidence, printed at every lost tap (`lostTapEvidence`): the JS thread from the perf beacon (`jsThreadAtTap`: SILENT / BUSY / FREE), the focused window and the window stack (a transient navigation bar of the immersive mode, a toast, a system dialog) and the InputDispatcher / gesture lines of the log. JS FREE + a system window or an input drop = HARNESS/SYSTEM; JS BUSY / SILENT = APP.
- **Command #67d, PROVEN + fixed (harness): the online flakes "Quick Match picker" / "Create Challenge" / "Login required" were a LOST SESSION.** PR #51 job 136866180504: the fresh signed-in app after the friend room (`pm clear` + `am start -W` + keyboard sign-in) lost its `am start -W` to adb's 90 s limit (logcat: the clear's own "remove task" killed the just-started process 0.4 s after it started), the failure was only logged, the cleared app was signed out ("Startup session check: no session found") and the next two scenarios failed on what a signed-out app shows. Now (`scripts/android/lib/onlineSession.mjs`, `androidOnlineSession.test.ts`): the fresh start is a SETUP step tried 3 times (a 1.5 s pause after `pm clear`, a 60 s launch limit, EVIDENCE per failed try); every `online: ` scenario first reads the session on the More screen and signs in again when it is lost (EVIDENCE "session was lost: re-signed in"), else fails with "harness could not sign in"; toHome's afresh start in the online slice is the signed-in one. UNPROVEN: why the clear's task removal sometimes lands after the launch (the 1.5 s pause is a mitigation, the retry is the fix).

## large-perf: board taps lost at the start of a bot game (#39, #40)

large-perf: board taps lost at the start of a bot game (#39, #40) — investigate (engine WebView load vs. input), then make it required. Until then its full e2e is informational (command #52; TESTING.md 45); its smoke stays required.

- **Command #67, PROVEN + fixed: the "lost" `tap {"text":"White"}` on the bot setup screen was not lost, and the JS thread was not blocked.** It was judged lost in EVERY large-perf run (the 5 runs of 2026-11-21, the two green ones too). The JS evidence of PR #50 job 136811414001: no stall >= 50 ms in the 20 s after the tap and a busy share of 40 %, the same 40 % the slice reports for an idle Bughouse window in the same run, so the thread was at rest. "JS SILENT" only said that the last report the driver had received was 3.3 s old when the line was printed (about one uiautomator dump time; why reports arrive late during dumps is UNPROVEN). The bot played Black in all 5 runs (the default is Random), so the tap landed. The cause: choosing a colour changed only a background colour, and the harness judges a tap by the words and the selected / checked flags of the tree. The chosen colour is now `aria-selected` with a testID `play-as-<w|b|random>` (`botColorPick.dom.test.tsx`, which also counts no timer and one list render per tap).
- **Command #67, OPEN (why large-perf stays informational): the bot stops answering mid-game.** 3 of those 5 runs failed on "the bot did not answer in 30 s before ply 4 / 7" or on later touches that could not select (it was the bot's turn). Replaying the scenario's own move choice against the bot's logged replies shows the game was NOT over, Black (the bot) to move, and the Diagnostics log had no line for that think. Cause UNPROVEN. Next evidence, now in the Diagnostics log the slice already prints: `[Engine] ... think start`, `think cancelled` and `bot move error` (`BotGameScreen`). A start with no end = the engine bridge never answered; no start = the bot's effect never asked.

## Rejoin after a reload / app kill: the two known limits (command #68: both closed; what is still not verified)

The persisted rejoin record (activeGame.ts / activeGameStorage.ts, TESTING.md §25) works for 2-player and 4 Player games.

**CLOSED - two tabs / devices of the same account.** The server seats whoever rejoins last and now tells the OLD socket: `seat_taken_over` (rooms.ts, which also unmaps the old socket so it can no longer act for the seat and its later disconnect starts no abandonment countdown) and `four_seat_taken_over` (fourPlayerRooms.ts), both `{ roomId }`. The old screen leaves the game with "This game was opened on another tab or device…" (`src/logic/seatTakeover.ts`), never rejoins again, and its exit keeps the shared rejoin record (two tabs of one profile share it). Tests: backend `test-rejoin-persist.mjs` sections 7 / 7b (two live sockets, one token); app `onlineSeatTakeover.dom.test.tsx`, `fourPlayerOnlineSession.test.ts`, `seatTakeover.test.ts`. **Bughouse covered (command #69):** `bug_rejoin` of a seat from a NEW socket sends `bug_seat_taken_over { roomId }` to the OLD one (bughouseRooms.ts; friend-room matches rejoin through the same call); the online session (`bughouseOnlineSession.ts`, `useBughouseOnlineGame`) drops the game with the same message, never rejoins (reconnect / Retry / a late rejoin answer), and the screen does not report the game as ended and exits with 'seatTakenOver', so App.tsx keeps the shared rejoin record. Tests: backend `test-bughouse-sockets.mjs` scenario 8 (two live sockets, one token: the first hears the event once, its next `bug_move` is refused); app `bughouseOnlineSession.test.ts`, `bughouseSeatTakeover.dom.test.tsx`, `seatTakeover.test.ts`. **Still open:** none of the three exercised in two real browser tabs or on two phones.

**CLOSED - a resumed tournament game re-registers.** After every successful `rejoin_game` of a tournament game (the record's `returnToTournamentId`) OnlineGameScreen sends `rejoin_tournament { tournamentId }` (`src/logic/tournamentReattach.ts`); the server (`tournaments.reattach`) moves the participant to the new socket, so standings pushes reach it. Only an existing participant of a started tournament; guests, outsiders and unknown ids are refused. Tests: backend `test-tournament.mjs` ("resume:" checks, real sockets); app `onlineSeatTakeover.dom.test.tsx`, `seatTakeover.test.ts`. **Still not verified:** in a browser or on a phone with two logged-in players (the e2e has no tournament scenario).

## Spell Chess: what it still leaves out

Built on the `paired/spell-chess` branches (rules, Local, Bots and Online together; see TESTING.md §18 and the backend's §21 for what is tested and mutation-checked). The old status log that used to sit here ("no test-spell.mjs", "no mutation run", "tsx cannot run in the sandbox") is obsolete:
`test-spell.mjs`, a real-socket scenario in `test-multiplayer.mjs`, the mutation checks and the live opponent script all exist now. What is still open:

- **No premoves, no Hint** (by design: a queued move cannot carry a cast, and a possible cast changes which moves are legal after the opponent's reply). If premoves are ever wanted they need a cast-aware premove model first.
- **The bot's moves are Stockfish's, its casts a heuristic.** Stockfish has no concept of Freeze, so when its suggestion is a frozen piece the bot falls back to a random legal move (`getSpellChessLegalMoves`); the cast (`chooseSpellChessBotCast`) is an ELO-scaled chance plus a few rules of thumb, not a search. A strong bot therefore does not play Spell Chess strongly.
- **Not offered in Tournaments or Engine-vs-Engine**, and **not checked: the Analysis screen on a finished Spell game** (the analysis engine knows nothing about spells; the saved PGN carries a `[Variant "Spell Chess"]` tag and `F@e4` / `J@d5` comment tags).
- **No React Native renderer in the project**: the board, the spell bar and the layout were verified in the web build (360x640, 390x760, 412x915), not on a device.
- **Online is offered in Quick Match and Challenge** (the variant picker); `npm run spell-opponent` (backend) is a manual guest opponent for exercising it from the app.

## Daily (correspondence) games Online

**What's wrong / what's missing.** Online play is live-only. Daily time controls (1–14 days) exist for Local and Bot
games but cannot be played Online: quick match pairs two players who are connected to the queue at the same moment,
and a room only lives while both sockets stay connected. Making Daily real is its own feature, not a picker entry:

- **Persisted game state.** `RoomManager` rooms are in-memory (lost on a server restart or a Render sleep). A Daily
  game needs the position, move list, clocks and players stored in Postgres and reloaded.
- **Abandonment exemption.** `ABANDONMENT_GRACE_MS` (45 s) forfeits a player who disconnects, whatever the time
  control — Daily must be exempt (the move clock is the only deadline).
- **Move timers across restarts.** `scheduleTimeout` uses `setTimeout`, which is neither persisted nor safe for very
  long delays; Daily needs a persisted deadline checked by a job.
- **Async pairing.** A challenge/queue entry has to survive while its owner is offline.
- **Move notifications** (push) so the opponent knows it is their turn.
- **A "my games" list** to find, resume and spectate ongoing Daily games.

**Found while adding "No time limit".** That one *is* offered Online now, as live-only play with hidden clocks
(see `isUnlimitedTimeControl` in the backend's `rooms.ts` and `playerClockText` in `src/logic/time.ts`). The
Challenge screen does not offer it (nor Daily) yet — a small follow-up since the server already accepts it.

## 4 Player Giveaway: what it still leaves out

Built on the `fourPlayerGiveaway` branches (workstreams W1-W5; roll-up at the top of TESTING.md). Local, Bots and Online all exist; these are the deliberate v1 limits:

- **No king promotion.** Promotion is Q/R/B/N only (kings are ordinary pieces that can be captured, but a pawn cannot become one) - the spec's decision, not a sourced rule.
- **No history, ratings, saved games or analysis** for Giveaway games (same reason as 4 Player Chess: the saved-game payload and PGN are 2-player shaped).
- **The bot is a v1 heuristic.** Same ELO dial as 4 Player Chess, no deep tier. It does not plan to get stuck on purpose (being stuck WINS) and looks only at the move and the NEXT seat, so it rarely engineers a win by running out of moves.
- **"Return to your game" shares one resume slot** on the 4 Player card, so a player in a Chess game and a Giveaway game at once is only offered one of them.
- **The setup screen says the rule twice** (the hint line and the intro paragraph): a copy tidy-up.
- **The 1000-ply cap is unreachable by random or bot play.** It is pinned by hand-built positions in the engine and parity tests, but no real-socket game has ever ended by it.
- **Not seen in a browser:** the D15 refusal screen (a server that does not echo the requested variant), a bot taking over a seat on screen, and the 4 Player Chess online screens after the variant changes (covered by the golden gate and pure tests only).
- **Everything else under "4 Player Chess: what it still leaves out"** that is not about points or check (private rooms, a persisted rejoin token, chat history after a reconnect, small cells on phones) applies unchanged.

## Chaturaji: what it still leaves out

Built on the `paired/chaturaji` branches (workstreams W0-W5, finished; TESTING.md sections 28-33 in the frontend, 29-34 in the backend; CHATURAJI_SPEC.md). Local, Bots and Online screens exist; these are the open items:

- **Chaturaji bot weight calibration (arena-based).** The weights in `chaturajiBot.ts` (points x1.5, the reply term 0.85, the end-of-game +-25, the king threat 0.3, the promotion bonus 0.5, the king-capture bonus 2) are a first version, pinned by tests so that changing one is a deliberate, visible act (`the weights, pinned by outcome` in `fourPlayerChaturajiBot.test.ts`). The natural way to tune them is an arena: seat each candidate weight set against the roster at the same ELO for a few hundred seeded games and keep what wins, then re-run the mutation set. No deep tier exists (the bot decides in about 0.5 ms at the top ELO, so there is no cap either).
- **No history, ratings, saved games or analysis for ANY 4-seat game** (4 Player Chess, Giveaway, Chaturaji): the saved-game payload, `GameHistoryEntry`, PGN and the analysis screen are 2-player shaped. CHATURAJI_SPEC.md sections 12-13 say so for Chaturaji; the W3 brief asked for a history entry and a replay, which the spec does not allow, so W3 did not build one. A 4-seat history would be one workstream for all three games: a seat-list / points / result record (`localGameHistory` has the storage), a move list with stepping (the engine's `playMove` replays from the start snapshot and the move labels are already logged on screen), and a Spectate-style read-only board.
- **The browser suite is nightly only.** `backend/scripts/e2e-browser` (scenarios A-I and T: ten rounds with every screen compared to the server, takeover and hand-back, reload, spectator, endings with the points breakdown, three variants never mixing, layout, an automatic promotion to a boat, the D15 refusal, touch) takes about 7 minutes, so it runs in the nightly workflow, not per push; the nightly checks out the frontend's DEFAULT branch, so its first meaningful run is the night after the Chaturaji merge (merged 20/10; what it must show: backend TESTING.md section 34, 1D - check it and close this note). Not covered: the D15 refusal is driven by rewriting the server's frame in the browser (a real older server is not available), touch is emulated (a real phone is not).
- **~~Set `NODE_ENV=production` on Render after the Chaturaji merge~~ - CLOSED 20/10: nothing to set.** Confirmed after the merge (backend PR #20, Render deploy `4b1c1b9` Live, `GET /health` answers `{"ok":true}`): the Render deploy log prints `[startup] NODE_ENV=production`, because Render sets `NODE_ENV=production` for Node services by default at runtime (its documentation says runtime only, not build time). The service still holds only `DATABASE_URL` and `JWT_SECRET`; do NOT add `NODE_ENV` by hand (it would also apply to the build). The test-only switches' production guard (`AUTH_RATE_LIMIT_TEST_OVERRIDE`, `FOUR_TEST_SEED`, `FOUR_TEST_SETUP_ENDPOINT`) is therefore active in production, and the build no longer depends on devDependencies in any case (`npm run check:productionInstall`). Backend TESTING.md section 34 keeps the analysis.
- **The real touch path is the same as every other board** (and since W5 the browser suite plays scenario A on an emulated touch phone, taps instead of clicks). Screen tests deliver a tap to the board as the display cell a finger would have hit (the pixel-to-cell step is `useBoardGestures`, shared by all boards and checked in the browser); long-press arrows were checked by `fourPlayerAnnotations.test.ts` (now also for the 8 x 8 board) and not re-driven on screen.
- **Cell sizes are pinned for 360 x 640 (36) and 412 x 915 (49)** and checked in the browser at those sizes; a very short window (a landscape phone) falls to the 28 px minimum and may need to scroll.
- **The "How to play" sheet is Chaturaji-only.** The other 4-seat games explain themselves in their intro lines; a shared sheet would be a copy of this component with its own text.

## 4 Player Chess: what it still leaves out

The engine (`src/logic/fourPlayer/`) is built so the rest slots in without rework, but none of these exist yet:

- **Teams and Solo modes.** `FourPlayerRules` already carries the knobs that differ (`promotionCoord` — Teams promotes on the 11th
  rank — and the point values); what is missing is the notion of allies (`attackers()` treats every other seat as an enemy) and the
  team/solo scoring and end conditions in `elimination.ts`.
- **Online — done, except the browser pass below: built and tested on the `fourPlayerOnline` branch (workstreams W0-W7).** Live Free-for-All with a queue per time control, bots filling to four,
  server bots taking over for a dropped player (retake until the game ends), spectating, chat, premoves, a real-socket end-to-end test and a nightly fuzz section. See
  `FOUR_PLAYER_ONLINE_SPEC.md` and the "4 Player Chess Online" roll-up at the top of TESTING.md. What is still out, by design (v1): private rooms / invite links, saved games / history /
  ratings / analysis of online games, Teams and Solo online, a persisted rejoin token (an app restart or web refresh forfeits the seat to a bot), chat history after a reconnect, and the bot
  promotion-nudge parity follow-up (the one server-bot behaviour only covered by the random parity games). **Partly open, found by the W7 close-out:** the 4 Player Chess player screens were never looked at
  rendered. The 4 Player Giveaway browser pass (its W5) covered the screens both variants share - queue, game, leave and "Return to your game", spectate list, resign, result card - so what is still unseen for CHESS is the variant-specific wording there and a bot takeover in the browser; do it with two humans (a lone human never gets bots) and
  the backend started with `FOUR_FILL_MS=3000 FOUR_GRACE_MS=3000` (a scripted guest socket works as the second human).
- **Saved games / history / rating / analysis.** Games are not saved: the saved-game payload, PGN and `GameHistoryEntry` are 2-player
  shaped, and Stockfish cannot analyse a 4-seat position. Needs a 4-player record format (chess.com's FEN4/PGN4 is the obvious dialect)
  before any of that.
- **Game length.** `FFA_RULES.maxPlies` is 1000 (chosen from measurements: ~95% of bot games end naturally by 800 plies);
  `HARD_MAX_PLIES` (5000) is the absolute ceiling. Other draw-like endings are not detected (repetition, no-progress, K+minor positions that
  cannot mate).
- **Under-promotion scoring.** A captured promoted queen is worth 1 point (chess.com's FFA table) while an under-promoted knight/bishop/rook
  is worth its ordinary value: a modelling decision, not a sourced rule; one line in `CAPTURE_POINTS`.
- **Scoring details not modelled.** Check-fork bonuses (checking two or three royals at once), draw claims, and points for mating an
  already-dead king. The numbers that are modelled live in `FFA_RULES`.
- **Bot finesse.** Strength is a heuristic dial (`botStrength`), not a calibrated rating: it is clearly monotonic across the roster, but two
  neighbouring roster bots are not reliably distinguishable in a handful of games. The bot looks only at the NEXT active seat; it never
  models the two seats that move after that.
- **Clocks.** Local only. The tick is 200 ms (a flag fall is noticed within 0.2 s), there is no pause, and Undo restores the clocks rather
  than keeping the time already spent.
- **Input.** Tap-to-select only (no drag-and-drop of pieces). Squares are ~26 px on a 390 px-wide phone (21 px on 360x640), which is tappable but small; a zoom or
  larger cells on tablets would help (tablets already get up to 34 px).
- **One premove implementation (follow-up cleanup).** BotGameScreen and OnlineGameScreen still carry their own inline premove slot (each has a
  `TODO(follow-up cleanup)` comment at it); `logic/usePremove.ts` + `logic/premove.ts` are the shared form the 4 Player screen uses. Migrating the
  2-player screens is a pure refactor, deliberately left alone until Online can be properly exercised. Note the shared hook clears its "illegal"
  notice after the player has moved, where the inline copies keep it until the next premove/cancel: decide which behaviour wins when they merge.
- **Threefold repetition / no-progress draws** are not detected (the ply cap — 1000 — ends a runaway game by points instead).

## Crazyhouse: no analysis / Game Review, and per-ply state helpers could be shared

**What's missing.** A saved Crazyhouse game cannot be opened for analysis or Game Review: Stockfish cannot read a reserve or
play a drop, and `replayPgn` / `parsePgn` refuse `[Variant "Crazyhouse"]` (the `P@e5` drops are not moves, and the reserves and
promoted pieces are not in a PGN). Supporting it would need a Crazyhouse-capable engine (e.g. Fairy-Stockfish via UCI_Variant) plus a
PGN/FEN dialect that carries the pockets and the `~` promoted marks (the same dialect lichess/chess.com use).

**Small follow-up.** `src/logic/perPlyState.ts` (`latestPlyState` / `plyStateAtView`) is the shared way to read per-ply side-channel state.
Crazyhouse uses it; Duck Chess (`displayDuck`) and Spell Chess (`displaySpellState`) still carry equivalent inline copies in each game screen and
could migrate to it without any behaviour change.

## Bughouse: what W0, W1 and W2 built, and what is left (BUGHOUSE_SPEC.md sections 7 and 9)

Built (branch `paired/bughouse`, both repos): the mutation harness, the Crazyhouse golden, the four Crazyhouse additions, the generated mirror `sync:bughouse`, the pure engine in `src/logic/bughouse/`
(match, `settle`, `stuck`, results without a draw, snapshot, premove resolution), and (W2) the SERVER: `BughouseRoomManager`, the matchmaker, the `bug_*` handlers, the wire contract (`wire.ts`, mirrored), the bot
(`bot.ts`, mirrored), team chat and quick messages. **Nothing is reachable from a menu yet** (the server side is wired in `backend/src/index.ts`, but no client speaks `bug_*`). Left, in order: W3a / W3b the
screens and the multi-touch layer, W4 the online client, W5 premoves, W6 friend rooms, W7 real-socket scenarios beyond W2's, W8 browser end-to-end, W9 close-out (this is also where `/health/client-ip` may go).
Known limits of what exists:
- **`legalMovesOn` / `legalActions` cost about 3 ms a position** (chess.js lists each move with its notation and two FENs). The funnel never calls them (`applyAction` validates one move directly, about 0.2 ms);
  the bot uses chess.js's string list (~0.25 ms) instead, and a UI that highlights squares should ask for one piece's moves, not the whole list.
- **The Bughouse bot is NOT partner-aware (v1).** It drops what is in its pocket on its own merits (safe squares, checks, mates, material) and never plans around what its partner could capture, never uses premoves and never
  sends quick messages. Partner awareness (hold a piece for the partner's coming mate, ask for a piece) is the optional 3-4 day step of BUGHOUSE_SPEC.md section 7. The ELO dial is the chance of using the scored choice;
  the cost does not grow with it (p99 about 10-16 ms at every tier), so the server does not clamp the strength.
- **The 8-messages-per-10-s quick-message limit can never refuse anyone while the 1.5 s interval holds** (messages 1.5 s apart: at most 7 fit in 10 s). It is kept as a second line of defence and pinned white-box;
  if the interval is ever relaxed it becomes the binding rule.
- **One game at a time is not enforced ACROSS the managers**: a socket seated in a 4-seat game can still queue for Bughouse (and the same already holds between the 2-player and 4-seat servers). The W4 client must keep
  one active game; if it ever needs a server rule, the three handlers need one shared "seated anywhere" check.
- **Friend rooms (W6) plug in at two places only**: `BughouseMatchmaker.joinGroup` (a pair is one group that is never split) and `placeGroups` (the one function that assigns seats; today a uniform shuffle).
- **State is in memory**: a server restart ends every match (the result is not even recorded: nothing is persisted for Bughouse).
- **The whole-match model test compares full legal lists on a sample** (one commit in 25 of the board that moved, and every commit of every 50th match): every list is also exercised by playing the model's moves
  and by the per-board differential on thousands of positions. A future change that makes the engine list an EXTRA illegal move which no test plays would be caught by the differential, not by the model.
- **`Bughouse` text snapshots are canonical-only on read** (the FEN must be exactly what the engine writes): a snapshot written by a future engine that changes the FEN writer must bump `SNAPSHOT_VERSION`.

## Bughouse Local (W3a): what it still leaves out

Built on `paired/bughouse` (TESTING.md section 37, BUGHOUSE_SPEC.md section 9). Open:

- **Humans on both boards: built in W3b** (TESTING.md section 38; the leftovers are in "Bughouse Local (W3b)" below).
- **No premoves** in Local, also with one human (W5).
- **Not checked in the browser:** pass-and-play (dom-tested only), dark theme, a human mate or promotion. Not checked on a device (Expo Go): taps on the board and the 36 px landscape bar are web-verified only.
- **The partner thumbnail shows its pockets as text** ("Q1 R2 N2 P8") and its status as a sentence; a long pocket does not wrap on a 360 px phone beside the 96 px board (it fits in the tests and the browser pass, but a pocket of 20 pieces was not tried).
- **FIXED (command #71e): Bughouse bots play at a human-like pace**, Local and Online alike (backend `bughouseConfig.ts` `bugBotThinkMs` = app `bughouseLocal.ts` `bughouseBotThinkMs`): about initial / 60 + increment / 2 a move inside 1 s .. 8 s (+-20 % seeded spread, never under 1 s: 1 .. 9.6 s; "No time limit" 4 .. 6 s), faster on a low clock and always 1 s short of the bot's own flag. They used to wait 200 ms (bullet) / 450 ms whatever the control, so two bots finished a 60-minute board in 1-2 minutes. The 4-seat games keep their 200 / 450 ms.
- **FIXED on `fix/chaturaji-premove-seed` ([EM-Chess PR 25](https://github.com/EMChess007/EM-Chess/pull/25), command #25, not yet merged into this branch - delete this entry when it is):** the Chaturaji premove dom test ("a premove queued while the bots move ...") left a different page on every run because its 400-ELO bots draw from the unseeded `Math.random`; seeded now, with a regression test and a 20-run identical-hash proof.
- **A game left on the game-over card keeps its two boards mounted** until Rematch or Back; nothing is saved (no history, rating or PGN for Bughouse, B18).


## Bughouse Local (W3b): humans on both boards - what it still leaves out

Built on `paired/bughouse` (TESTING.md section 38, BUGHOUSE_SPEC.md section 9). Open:

- **Not verified on a real phone.** Two real fingers on Android (Expo Go) and on an iPhone were never tried; only web (Chromium, CDP touches) is checked. The hand-check list is in the command #25 report. If native `onTouch*` events do not arrive together, the fallback is `react-native-gesture-handler` (a new native dependency: ask first) with the same reducers and tests.
- **The app is locked to portrait** (`app.json` `"orientation": "portrait"`): on a phone the landscape side-by-side layout and the rotate overlay never show; they matter on tablets and on web. Unlocking is a separate decision.
- **Accessibility of the dual chips and buttons**: they are plain Views with raw touch handlers (the responder system is not allowed on these boards), so a screen reader's "activate" gesture may not reach them (a Pressable's `onPress` does). Not tried with TalkBack / VoiceOver.
- **react-native-web logs "Cannot find single active touch"** from its own responder store on some multi-touch sequences in development (seen once in the spike's server log, not in the final browser run); not ours, no effect on play.
- **Resign has no confirmation** (as in W3a) and, with two teams at the device, sits one tap from the other team's button.
- **The thumbnail swap, premoves and quick messages do not exist in this layout** (by design: both boards are always visible; premoves are off with 2+ humans; Local has no messages).
- **One shared device, two people**: no seat-side orientation (a tablet flat on a table, each person facing a board, would want one board rotated 180 degrees); the spec orients to the colour, not to the person.

## Chaturaji bot: a raised `KING_LOSS` is not pinned by any test - FIXED on `fix/chaturaji-premove-seed` (PR 25, not yet merged into this branch: delete this section when it is)

Pinned there by a hand-built position (a knight takes a boat with a triple fork and hands over its king: taken at 14, declined from about 21 up) with the exact score as literals; the mutants 28 / 100 / 1000 / 15 / 20 / 13 / 7 / 0 are all killed. The original note follows.

Found on the cloud VM (command #25-cloud) when the constants mutation set was rebuilt in the repo (`scripts/mutation/configs/chaturaji-bot-constants.config.cjs`, 9 of 9 killed). `KING_LOSS` in `chaturajiBot.ts` LOWERED (14 -> 0, 14 -> 7) is killed by `fourPlayerChaturajiBot.test.ts`; RAISED (14 -> 28, 100, 1000) survives it. Not proven equivalent: a larger loss may change a choice between a big capture and a king at risk, and no hand-built position there pins an upper bound. Start with a position where a capture worth more than 14 points leaves a king attackable, and decide which move the bot must pick.

## Resign and clocks on a lost connection in the OTHER online modes (command #90b: found by reading, not reproduced)
- `four_resign` (`fourPlayerOnlineSession.ts`) and the in-game 2-player `resign` (`OnlineGameScreen.tsx` `handleResign`; it has no answer deadline either) are still one emit: the same loss as Bughouse's is possible.
- `useFourPlayerOnlineGame.ts` still estimates the server's instant with `Date.now()`: a time correction of the phone moves its clocks until the next snapshot (`steadyClock.ts` is the fix).

## Bughouse W4b: what the online client does not have yet (command #28; mostly done in command #29)

**Done in #29:** the spectator screen and Spectate list section, the persisted rejoin + "Return to your game", the Quick grid with its toast, the team-chat panel, W5 premoves (BUGHOUSE_SPEC.md build log). **Still open:** the clock icon with the quick message for 8 s on the partner's clock; the queue / online-game screens in the WEB device matrix (a login fixture; `android-e2e` covers them on the phone); optimistic drops with rollback; chained premoves (spec: optional); a "Return to your game" check in `android-e2e` through the menu link (the restart test walks straight back in).

*The original list (command #28):* the online core is in (BUGHOUSE_SPEC.md build log, TESTING.md section 44). Still to do from the W4 row: the spectator screen and the Spectate list section, the persisted rejoin across an app restart (a third `ActiveOnlineGame` kind in `activeGame.ts`) with the "Return to your game" link, the Quick grid (ten codes) with toast and clock icon, the team-chat panel ("Team chat - only your partner sees this"), and the device-matrix screens for the queue and the online game (they need a login: a fixture or a persisted test session). A game with ONE human never starts by design (two humans minimum): consider a "play against bots now" start for a lone player (a server change, W2 matchmaker) - until then use `npm run bughouseBuddy`.
